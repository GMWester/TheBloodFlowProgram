/*!
 * BloodReEncoder repair: what a file is, from its first bytes, for every file that is not a video,
 * sound or picture the media repair knows (archives, documents, programs, fonts, databases, other
 * pictures, 3D models, disk images and text), whether its name is right, and cheap checks that tell
 * a cut-off or damaged file from a whole one. Licensed GPL-2.0-only.
 *
 *   RepairKinds.identify(head, name) -> null (media: left to js/repair.js) | Kind
 *     Kind = { id, label, article, ext, exts, group, repair, danger, at, wrongName, encoding }
 *     group: archive | document | program | font | database | picture | model | disk | sound | text | other
 *     repair: 'zip' | 'pdf' | 'gzip' | 'tar' | 'text' | 'bfza' | null (only checked)
 *   RepairKinds.check(file, kind) -> Promise<[problem]>   file = { size, read(from, to) }
 *   RepairKinds.named(kind)  -> 'a Word document'
 *   RepairKinds.namedExt(ext) -> 'a PDF document' | 'a .xyz file'
 *   RepairKinds.binaryExt(ext) -> files named so are never text
 *   RepairKinds.addMediaKinds({ id: { label, exts } }) (the media repair's kinds, for their names)
 *   RepairKinds.ZIP_EXTS
 */
(function (root) {
  'use strict';
  var K = {};
  function str(b, o, n) { var s = ''; for (var i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]); return s; }
  function u16le(b, o) { return b[o] | (b[o + 1] << 8); }
  function u16be(b, o) { return (b[o] << 8) | b[o + 1]; }
  function u32le(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216; }
  function u32be(b, o) { return b[o] * 16777216 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]); }
  function u64le(b, o) { return u32le(b, o) + u32le(b, o + 4) * 4294967296; }
  function u64be(b, o) { return u32be(b, o) * 4294967296 + u32be(b, o + 4); }
  function extOf(n) { var m = /\.([a-z0-9]+)$/i.exec(String(n || '')); return m ? m[1].toLowerCase() : ''; }
  function list(s) { return s.split(' ').map(function (e) { return e === '-' ? '' : e; }); }
  function bytesText(n) {
    if (n < 1024) return n + (n === 1 ? ' byte' : ' bytes');
    if (n < 1048576) return Math.round(n / 1024) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(1) + ' GB';
  }
  function cut(need, size) { return need > size ? ['it is cut off: the last ' + bytesText(need - size) + ' are missing'] : []; }
  function read(file, from, n) { return file.read(from, Math.min(file.size, from + n)); }

  // ------------------------------------------------------------------ the table
  var ROWS = [], BY_ID = {};
  function row(id, label, ext, exts, group, test, more) {
    var r = { id: id, label: label, ext: ext, exts: list(exts), group: group, test: test, repair: null, danger: false, article: null, check: null };
    for (var k in more || {}) r[k] = more[k];
    ROWS.push(r);
    BY_ID[id] = r;
    return r;
  }
  function sig(s, at) { at = at || 0; return function (b) { return str(b, at, s.length) === s; }; }
  function bytes(arr, at) { at = at || 0; return function (b) { for (var i = 0; i < arr.length; i++) if (b[at + i] !== arr[i]) return false; return true; }; }
  /** A check that only needs the size the file says it has. */
  function needs(fn) { return function (file, head) { var n = fn(head, file.size); return Promise.resolve(n ? cut(n, file.size) : []); }; }

  // ZIP and the kinds built on it (found by js/repair.js through zipKind, never by a test of their own)
  var never = function () { return false; };
  var zipRows = [
    row('docx', 'Word document', 'docx', 'docx docm dotx dotm', 'document', never, { main: ['word/document.xml', 'Word'] }),
    row('xlsx', 'Excel workbook', 'xlsx', 'xlsx xlsm xltx xltm xlam', 'document', never, { main: ['xl/workbook.xml', 'Excel'] }),
    row('pptx', 'PowerPoint presentation', 'pptx', 'pptx pptm potx potm ppsx ppsm', 'document', never, { main: ['ppt/presentation.xml', 'PowerPoint'] }),
    row('odt', 'OpenDocument text', 'odt', 'odt ott', 'document', never, { main: ['content.xml', 'LibreOffice'] }),
    row('ods', 'OpenDocument spreadsheet', 'ods', 'ods ots', 'document', never, { main: ['content.xml', 'LibreOffice'] }),
    row('odp', 'OpenDocument presentation', 'odp', 'odp otp', 'document', never, { main: ['content.xml', 'LibreOffice'] }),
    row('odg', 'OpenDocument drawing', 'odg', 'odg otg', 'document', never, { main: ['content.xml', 'LibreOffice'] }),
    row('epub', 'EPUB book', 'epub', 'epub', 'document', never, { main: ['META-INF/container.xml', 'e-book readers'] }),
    row('xps', 'XPS document', 'xps', 'xps oxps', 'document', never),
    row('apk', 'Android app', 'apk', 'apk aab apks xapk', 'program', never, { danger: true }),
    row('jar', 'Java program', 'jar', 'jar war ear', 'program', never, { danger: true }),
    row('ipa', 'iPhone app', 'ipa', 'ipa', 'program', never, { danger: true }),
    row('msix', 'Windows app package', 'msix', 'msix appx msixbundle appxbundle', 'program', never, { danger: true }),
    row('3mf', '3D model (3MF)', '3mf', '3mf', 'model', never),
    row('kmz', 'Google Earth file', 'kmz', 'kmz', 'other', never),
    row('cbz', 'comic book', 'cbz', 'cbz', 'document', never),
    row('zip', 'ZIP archive', 'zip', 'zip zipx', 'archive', never)
  ];
  zipRows.forEach(function (r) { r.repair = 'zip'; });
  var ZIP_EXTS = [];
  zipRows.forEach(function (r) { r.exts.forEach(function (e) { if (ZIP_EXTS.indexOf(e) < 0) ZIP_EXTS.push(e); }); });
  list('xpi crx pk3 pk4 sb3 love mcpack mcworld mcaddon idml aar egg odf odb odc odm oxt sxw sxc sxi sxd stw whl nupkg vsix kra ora usdz pages numbers key sketch xmind gadget').forEach(function (e) { if (ZIP_EXTS.indexOf(e) < 0) ZIP_EXTS.push(e); });
  K.ZIP_EXTS = ZIP_EXTS;

  // archives
  row('gzip', 'gzip archive', 'gz', 'gz gzip tgz taz svgz emz wmz', 'archive', bytes([0x1f, 0x8b, 0x08]), { repair: 'gzip' });
  row('bfza', 'Blood Flow Zip Archive', 'bfza', 'bfza', 'archive', bytes([0x89, 0x42, 0x46, 0x5a, 0x41, 0x0d, 0x0a, 0x1a]), { repair: 'bfza' });
  row('bzip2', 'bzip2 archive', 'bz2', 'bz2 bzip2 tbz tbz2', 'archive', function (b) { return str(b, 0, 3) === 'BZh' && b[3] >= 0x31 && b[3] <= 0x39 && bytes([0x31, 0x41, 0x59, 0x26, 0x53, 0x59], 4)(b); }, { check: bz2Check });
  row('xz', 'xz archive', 'xz', 'xz txz', 'archive', bytes([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]), { article: 'an', check: xzCheck });
  row('7z', '7-Zip archive', '7z', '7z cb7', 'archive', bytes([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]), { check: sevenCheck });
  row('rar', 'RAR archive', 'rar', 'rar cbr', 'archive', function (b) { return str(b, 0, 6) === 'Rar!\x1a\x07' && (b[6] === 0 || (b[6] === 1 && b[7] === 0)); });
  row('zstd', 'Zstandard archive', 'zst', 'zst zstd tzst', 'archive', bytes([0x28, 0xb5, 0x2f, 0xfd]));
  row('lz4', 'LZ4 archive', 'lz4', 'lz4', 'archive', bytes([0x04, 0x22, 0x4d, 0x18]));
  row('cab', 'Windows cabinet archive', 'cab', 'cab', 'archive', sig('MSCF\0\0\0\0'), { check: needs(function (b) { return u32le(b, 8); }) });
  row('compress', 'compress archive (.Z)', 'z', 'z taz', 'archive', bytes([0x1f, 0x9d]));
  row('deb', 'Debian package', 'deb', 'deb udeb', 'program', sig('!<arch>\ndebian-binary'), { danger: true });
  row('ar', 'ar archive', 'a', 'a lib ar', 'archive', sig('!<arch>\n'));
  row('rpm', 'RPM package', 'rpm', 'rpm', 'program', bytes([0xed, 0xab, 0xee, 0xdb]), { danger: true });
  row('xar', 'macOS installer package', 'pkg', 'pkg xar mpkg', 'program', sig('xar!'), { danger: true });
  row('zim', 'ZIM archive (offline Wikipedia)', 'zim', 'zim', 'archive', bytes([0x5a, 0x49, 0x4d, 0x04]), { check: needs(function (b) { return b.length >= 80 ? u64le(b, 72) + 16 : 0; }) });
  row('vhdx', 'virtual disk (VHDX)', 'vhdx', 'vhdx avhdx', 'disk', sig('vhdxfile'));
  row('vmdk', 'virtual disk (VMDK)', 'vmdk', 'vmdk', 'disk', sig('KDMV'));
  row('qcow2', 'virtual disk (QCOW2)', 'qcow2', 'qcow2 qcow img', 'disk', sig('QFI\xfb'));

  // documents
  row('pdf', 'PDF document', 'pdf', 'pdf ai', 'document', never, { repair: 'pdf' });
  var oleRows = [
    row('doc', 'Word 97-2003 document', 'doc', 'doc dot wiz', 'document', never, { check: oleCheck }),
    row('xls', 'Excel 97-2003 workbook', 'xls', 'xls xlt xla xlw', 'document', never, { check: oleCheck }),
    row('ppt', 'PowerPoint 97-2003 presentation', 'ppt', 'ppt pps pot', 'document', never, { check: oleCheck }),
    row('msg', 'Outlook message', 'msg', 'msg oft', 'document', never, { check: oleCheck }),
    row('msi', 'Windows installer', 'msi', 'msi msp msm', 'program', never, { danger: true, check: oleCheck }),
    row('ole', 'Office 97-2003 file', 'doc', 'doc dot xls xlt xla ppt pps pot msg oft msi msp vsd vss pub mpp one db cfb ole', 'document', never, { lenient: true, check: oleCheck })
  ];
  // a Type 1 font (before PostScript: it starts like one)
  var T1 = /^%!(PS-AdobeFont|FontType1)/;
  row('type1', 'Type 1 font', 'pfb', 'pfb pfa t1', 'font', function (b) { return (b[0] === 0x80 && b[1] === 1 && T1.test(str(b, 6, 16))) || T1.test(str(b, 0, 16)); }, { check: pfbCheck });
  row('rtf', 'Rich Text document', 'rtf', 'rtf doc wri', 'document', sig('{\\rtf'), { check: rtfCheck });
  row('ps', 'PostScript document', 'ps', 'ps eps epsf epsi ai', 'document', function (b) { return str(b, 0, 4) === '%!PS' || bytes([0xc5, 0xd0, 0xd3, 0xc6])(b); });
  row('djvu', 'DjVu document', 'djvu', 'djvu djv', 'document', sig('AT&TFORM'));
  row('chm', 'Windows help file', 'chm', 'chm', 'document', sig('ITSF'));
  row('mobi', 'Mobipocket e-book', 'mobi', 'mobi azw azw3 prc pdb', 'document', sig('BOOKMOBI', 60));
  row('bplist', 'property list', 'plist', 'plist', 'document', sig('bplist00'));

  // programs
  var PE_EXTS = 'exe dll sys scr ocx cpl efi mui com drv ax node pyd';
  function peAt(b) { var p = b.length > 64 ? u32le(b, 60) : 0; return str(b, 0, 2) === 'MZ' && p > 0 && p + 24 < b.length && str(b, p, 4) === 'PE\0\0' ? p : 0; }
  row('dll', 'Windows library (DLL)', 'dll', PE_EXTS, 'program', function (b) { var p = peAt(b); return !!p && !!(u16le(b, p + 22) & 0x2000); }, { danger: true, check: peCheck });
  row('exe', 'Windows program', 'exe', PE_EXTS, 'program', function (b) { return !!peAt(b); }, { danger: true, check: peCheck });
  row('elf', 'Linux program', '', '- so o ko elf axf prx mod', 'program', function (b) { return bytes([0x7f, 0x45, 0x4c, 0x46])(b) && (b[4] === 1 || b[4] === 2) && (b[5] === 1 || b[5] === 2); }, { danger: true, check: elfCheck });
  row('macho', 'macOS program', '', '- dylib bundle so o', 'program', function (b) {
    var m = u32be(b, 0);
    if (m === 0xfeedface || m === 0xfeedfacf || m === 0xcefaedfe || m === 0xcffaedfe) return true;
    return (m === 0xcafebabe || m === 0xcafebabf) && u32be(b, 4) > 0 && u32be(b, 4) < 30;
  }, { danger: true });
  row('class', 'Java class file', 'class', 'class', 'program', function (b) { return u32be(b, 0) === 0xcafebabe && u32be(b, 4) >= 30; }, { danger: true });
  row('dex', 'Android program (DEX)', 'dex', 'dex', 'program', function (b) { return str(b, 0, 4) === 'dex\n' && /^\d{3}$/.test(str(b, 4, 3)) && b[7] === 0; }, { danger: true, check: needs(function (b) { return u32le(b, 32); }) });
  row('wasm', 'WebAssembly module', 'wasm', 'wasm', 'program', bytes([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), { danger: true, check: wasmCheck });
  row('lnk', 'Windows shortcut', 'lnk', 'lnk', 'program', bytes([0x4c, 0, 0, 0, 1, 0x14, 2, 0]), { danger: true });

  // fonts
  row('ttf', 'TrueType font', 'ttf', 'ttf', 'font', function (b) { var n = u16be(b, 4); return (bytes([0, 1, 0, 0])(b) || str(b, 0, 4) === 'true') && n > 0 && n <= 100; }, { check: fontCheck });
  row('otf', 'OpenType font', 'otf', 'otf', 'font', function (b) { var n = u16be(b, 4); return str(b, 0, 4) === 'OTTO' && n > 0 && n <= 100; }, { check: fontCheck });
  row('ttc', 'font collection', 'ttc', 'ttc otc', 'font', sig('ttcf'));
  row('woff', 'web font (WOFF)', 'woff', 'woff', 'font', sig('wOFF'), { check: needs(function (b) { return u32be(b, 8); }) });
  row('woff2', 'web font (WOFF2)', 'woff2', 'woff2', 'font', sig('wOF2'), { check: needs(function (b) { return u32be(b, 8); }) });

  // databases
  row('sqlite', 'SQLite database', 'sqlite', 'sqlite sqlite3 db db3 s3db sl3 sqlitedb', 'database', sig('SQLite format 3\0'), { check: sqliteCheck });
  row('access', 'Access database', 'accdb', 'mdb accdb mde accde', 'database', function (b) { return bytes([0, 1, 0, 0])(b) && /^Standard (Jet|ACE) DB/.test(str(b, 4, 15)); });
  row('pst', 'Outlook mailbox', 'pst', 'pst ost', 'database', sig('!BDN'));

  // pictures the picture repair does not know, 3D models and the rest
  var RAW = list('dng cr2 nef nrw arw srf sr2 orf pef srw erf 3fr kdc rw2 iiq raw mos mef');
  row('tiff', 'TIFF picture', 'tif', 'tif tiff ' + RAW.join(' '), 'picture', function (b) { var s = str(b, 0, 4); return s === 'II*\0' || s === 'MM\0*' || s === 'IIRO' || s === 'IIRS' || s === 'IIU\0' || s === 'II+\0' || s === 'MM\0+'; }, { check: tiffCheck });
  row('psd', 'Photoshop document', 'psd', 'psd psb', 'picture', sig('8BPS'), { check: psdCheck });
  row('xcf', 'GIMP picture', 'xcf', 'xcf', 'picture', sig('gimp xcf'));
  row('glb', 'glTF 3D model', 'glb', 'glb vrm', 'model', function (b) { return str(b, 0, 4) === 'glTF' && u32le(b, 4) === 2; }, { check: needs(function (b) { return u32le(b, 8); }) });
  row('fbx', 'FBX 3D model', 'fbx', 'fbx', 'model', sig('Kaydara FBX Binary'));
  row('blend', 'Blender scene', 'blend', 'blend', 'model', sig('BLENDER'));
  row('dwg', 'AutoCAD drawing', 'dwg', 'dwg', 'model', function (b) { return /^AC10\d\d$/.test(str(b, 0, 6)); });
  row('midi', 'MIDI music file', 'mid', 'mid midi kar rmi', 'sound', sig('MThd'), { check: midiCheck });
  row('pcap', 'network capture', 'pcap', 'pcap cap dmp', 'other', function (b) { var m = u32be(b, 0); return m === 0xd4c3b2a1 || m === 0xa1b2c3d4 || m === 0x4d3cb2a1 || m === 0xa1b23c4d; });
  row('pcapng', 'network capture (pcapng)', 'pcapng', 'pcapng ntar', 'other', bytes([0x0a, 0x0d, 0x0d, 0x0a]));
  row('torrent', 'torrent file', 'torrent', 'torrent', 'other', function (b) { return /^d(8:announce|13:announce-list|4:info|7:comment)/.test(str(b, 0, 20)); });
  row('tar', 'TAR archive', 'tar', 'tar ova cbt', 'archive', never, { repair: 'tar' });
  row('iso', 'disc image (ISO)', 'iso', 'iso', 'disk', function (b) { return str(b, 32769, 5) === 'CD001'; }, { check: needs(function (b) { return u32le(b, 32848) * u16le(b, 32896); }) });

  // text, found by its contents (the names below only name them: text can be called anything)
  row('html', 'web page (HTML)', 'html', 'html htm xhtml shtml mht mhtml', 'text', never, { repair: 'text', text: true });
  row('xml', 'XML file', 'xml', 'xml', 'text', never, { repair: 'text', text: true });
  row('json', 'JSON file', 'json', 'json', 'text', never, { repair: 'text', text: true, check: jsonCheck });
  row('text', 'text file', 'txt', 'txt text log md csv', 'text', never, { repair: 'text', text: true });

  // ------------------------------------------------------------------ what a file is
  var MEDIA = {};
  /** Files named so are never text: text under such a name is a message saved instead of the file. */
  var NOT_TEXT = list('pdf zip docx xlsx pptx odt ods odp epub apk jar exe dll msi dmg iso 7z rar gz tgz bz2 xz tar mp4 m4v m4a mov mkv webm avi wmv flv mp3 flac wav ogg opus aac jpg jpeg png gif webp bmp tif tiff heic avif psd ttf otf woff woff2 sqlite deb rpm cab msix appx ipa bmmf bgsi zim djvu mobi azw3 cbz cbr glb fbx blend 3mf dwg');
  K.binaryExt = function (ext) { return NOT_TEXT.indexOf(String(ext || '').toLowerCase()) >= 0; };

  function zipAt(b, ext) {
    if (str(b, 0, 4) === 'PK\x03\x04' || str(b, 0, 4) === 'PK\x05\x06') return 0;
    if (ZIP_EXTS.indexOf(ext) < 0) return -1;
    for (var i = 1; i + 30 < Math.min(b.length, 65536); i++) if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 3 && b[i + 3] === 4) return i;
    return -1;
  }
  /** Entry names readable in the head, and what a stored `mimetype` entry says. */
  function zipNames(b, at) {
    var names = [], mime = null;
    for (var i = at; i + 30 <= b.length; i++) {
      if (b[i] !== 0x50 || b[i + 1] !== 0x4b || b[i + 2] !== 3 || b[i + 3] !== 4) continue;
      var n = u16le(b, i + 26), m = u16le(b, i + 28);
      if (!n || n > 1024 || i + 30 + n > b.length) continue;
      var name = str(b, i + 30, n);
      names.push(name);
      if (name === 'mimetype' && u16le(b, i + 8) === 0 && !(u16le(b, i + 6) & 8)) {
        var cs = u32le(b, i + 18), d = i + 30 + n + m;
        if (cs < 200 && d + cs <= b.length) mime = str(b, d, cs).trim();
      }
      i += 29 + n;
    }
    return { names: names, mime: mime };
  }
  function zipKind(b, at, ext) {
    var z = zipNames(b, at), mt = z.mime || '';
    var od = /^application\/vnd\.oasis\.opendocument\.(text|spreadsheet|presentation|graphics)(-template)?$/.exec(mt);
    if (od) return { text: 'odt', spreadsheet: 'ods', presentation: 'odp', graphics: 'odg' }[od[1]];
    if (mt === 'application/epub+zip') return 'epub';
    function has(re) { for (var i = 0; i < z.names.length; i++) if (re.test(z.names[i])) return true; return false; }
    if (has(/^word\//)) return 'docx';
    if (has(/^xl\//)) return 'xlsx';
    if (has(/^ppt\//)) return 'pptx';
    if (has(/^(FixedDocSeq|FixedDocumentSequence)\.fdseq$/)) return 'xps';
    if (has(/^AndroidManifest\.xml$/)) return 'apk';
    if (has(/^Payload\//)) return 'ipa';
    if (has(/^(AppxManifest\.xml|AppxMetadata\/)/)) return 'msix';
    if (has(/^META-INF\/MANIFEST\.MF$/) && has(/\.class$/)) return 'jar';
    if (has(/^3D\/3dmodel\.model$/)) return '3mf';
    if (has(/\.kml$/)) return 'kmz';
    for (var r = 0; r < zipRows.length; r++) if (zipRows[r].exts.indexOf(ext) >= 0) return zipRows[r].id;
    return 'zip';
  }
  /** UTF-16LE names of an old Office file's parts, anywhere in the head. */
  function has16(b, s, end0) {
    var first = s.charCodeAt(0), n = s.length;
    outer: for (var i = 0; i + n * 2 + (end0 ? 2 : 0) <= b.length; i++) {
      if (b[i] !== first || b[i + 1] !== 0) continue;
      for (var j = 1; j < n; j++) if (b[i + 2 * j] !== s.charCodeAt(j) || b[i + 2 * j + 1] !== 0) continue outer;
      if (end0 && (b[i + 2 * n] || b[i + 2 * n + 1])) continue;
      return true;
    }
    return false;
  }
  function oleKind(b, ext) {
    if (has16(b, 'WordDocument')) return 'doc';
    if (has16(b, 'Workbook') || has16(b, 'Book', true)) return 'xls';
    if (has16(b, 'PowerPoint Document')) return 'ppt';
    if (has16(b, '__substg1.0_')) return 'msg';
    for (var r = 0; r < oleRows.length - 1; r++) if (oleRows[r].exts.indexOf(ext) >= 0) return oleRows[r].id;
    return 'ole';
  }
  function tarSum(b, at) {
    if (b.length < at + 512) return false;
    var want = parseInt(str(b, at + 148, 8).replace(/[\0 ]+$/, '').trim(), 8);
    if (!(want >= 0)) return false;
    var s = 0, t = 0;
    for (var i = 0; i < 512; i++) { var c = i >= 148 && i < 156 ? 32 : b[at + i]; s += c; t += c > 127 ? c - 256 : c; }
    return s === want || t === want;
  }

  /** Text: { encoding } or null. Runs of zeros (what a crash leaves) do not make it binary. */
  var MEDIA_MAGIC = /^(ID3|OggS|fLaC|#!AMR|RIFF|FORM|caff|wvpk|FLV\x01|\.snd|MThd)/;
  function textOf(b) {
    if (!b.length || MEDIA_MAGIC.test(str(b, 0, 5))) return null;
    var end = b.length;
    while (end > 0 && b[end - 1] === 0) end--;
    if (!end) return null;
    var enc = null, at = 0, lim = Math.min(end, 65536), i;
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) { enc = 'utf-8'; at = 3; }
    else if (b[0] === 0xff && b[1] === 0xfe) { enc = 'utf-16le'; at = 2; }
    else if (b[0] === 0xfe && b[1] === 0xff) { enc = 'utf-16be'; at = 2; }
    if (!enc) {
      var z0 = 0, z1 = 0, pairs = 0;
      for (i = 0; i + 1 < lim; i += 2) { pairs++; if (!b[i]) z0++; if (!b[i + 1]) z1++; }
      if (pairs >= 4 && z1 > pairs * 0.3 && z0 < pairs * 0.05) enc = 'utf-16le';
      else if (pairs >= 4 && z0 > pairs * 0.3 && z1 < pairs * 0.05) enc = 'utf-16be';
    }
    var ctrl = 0, count = 0;
    if (enc === 'utf-16le' || enc === 'utf-16be') {
      var le = enc === 'utf-16le', zeros = 0;
      for (i = at; i + 1 < lim; i += 2) {
        var u = le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1];
        if (!u) { zeros++; continue; }
        if (zeros && zeros < 4) ctrl += zeros;
        zeros = 0;
        count++;
        if (u < 32 && u !== 9 && u !== 10 && u !== 13 && u !== 12 && u !== 27) ctrl++;
      }
      return count >= 8 && ctrl <= count * 0.01 ? { encoding: enc, at: at } : null;
    }
    var invalid = 0;
    i = at;
    while (i < lim) {
      var c = b[i];
      if (c === 0) {
        var r = i;
        while (r < lim && b[r] === 0) r++;
        if (r - i < 8 && r < lim) ctrl += r - i;
        i = r;
        continue;
      }
      count++;
      if (c < 32 || c === 127) { if (c !== 9 && c !== 10 && c !== 13 && c !== 12 && c !== 27) ctrl++; i++; continue; }
      if (c < 128) { i++; continue; }
      var len = c >= 0xc2 && c <= 0xdf ? 2 : c >= 0xe0 && c <= 0xef ? 3 : c >= 0xf0 && c <= 0xf4 ? 4 : 0, ok = len > 0;
      for (var q = 1; ok && q < len && i + q < lim; q++) if ((b[i + q] & 0xc0) !== 0x80) ok = false;
      if (ok) i += len; else { invalid++; i++; }
    }
    if (count < 1 || ctrl > count * 0.01 || invalid > count * 0.3) return null;
    return { encoding: enc || (invalid ? 'latin1' : 'utf-8'), at: at };
  }
  function textStart(b, t) {
    if (t.encoding === 'utf-16le' || t.encoding === 'utf-16be') {
      var s = '', le = t.encoding === 'utf-16le';
      for (var i = t.at; i + 1 < Math.min(b.length, t.at + 4096); i += 2) s += String.fromCharCode(le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
      return s;
    }
    return str(b, t.at, 2048);
  }
  var SVG = /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i;
  var HTML = /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>])/i;
  function textKind(s) {
    if (SVG.test(s)) return null;
    if (HTML.test(s)) return 'html';
    if (/^\s*<\?xml/.test(s)) return 'xml';
    if (/^\s*(\{\s*("|\})|\[\s*([\[\{"\-\d\]]|true|false|null))/.test(s)) return 'json';
    return 'text';
  }

  /**
   * Extensions some kind has. A name is wrong only when it is another kind's (or there is none):
   * an extension no kind has is an app's own name for its files (LibreOffice's autocorrect lists
   * are ZIPs named .dat, map tiles SQLite databases named .mbtiles).
   */
  var KNOWN = {};
  ROWS.forEach(function (r) { if (!r.text) r.exts.forEach(function (e) { if (e) KNOWN[e] = 1; }); });
  ZIP_EXTS.concat(NOT_TEXT).forEach(function (e) { KNOWN[e] = 1; });
  function knownExt(e) { return !!e && (KNOWN[e] === 1 || !!MEDIA[e]); }

  /** The Kind for a table row and the file's own extension. */
  function kindOf(r, ext, at, more) {
    var k = { id: r.id, label: r.label, article: r.article, ext: r.ext, exts: r.exts, group: r.group, repair: r.repair, danger: r.danger, at: at || 0, wrongName: false, encoding: null };
    for (var m in more || {}) k[m] = more[m];
    if (r.text) { k.wrongName = !!ext && K.binaryExt(ext); k.ext = k.wrongName ? r.ext : ext || 'txt'; return k; }
    var right;
    if (!ext) right = r.danger || r.lenient || r.exts.indexOf('') >= 0;
    else if (r.exts.indexOf(ext) >= 0 || !knownExt(ext)) right = true;
    else right = r.repair === 'zip' && (ext === 'zip' || (r.id === 'zip' && ZIP_EXTS.indexOf(ext) >= 0));
    k.wrongName = !right;
    k.ext = right ? ext : r.ext;
    if (r.id === 'tiff' && RAW.indexOf(ext) >= 0) k.label = 'camera RAW photo';
    return k;
  }

  K.identify = function (head, name) {
    var b = head, ext = extOf(name);
    if (!b || b.length < 2) return null;
    var z = zipAt(b, ext);
    if (z >= 0) return kindOf(BY_ID[zipKind(b, z, ext)], ext, z);
    var p = str(b, 0, 1024).indexOf('%PDF-');
    if (p === 0 || (p > 0 && BY_ID.pdf.exts.indexOf(ext) >= 0)) return kindOf(BY_ID.pdf, ext, p);
    if (bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])(b)) return kindOf(BY_ID[oleKind(b, ext)], ext, 0);
    for (var i = 0; i < ROWS.length; i++) {
      var r = ROWS[i];
      if (r.test !== never && r.test(b)) return kindOf(r, ext, 0);
    }
    if (str(b, 257, 5) === 'ustar' || (ext === 'tar' && tarSum(b, 0))) return kindOf(BY_ID.tar, ext, 0);
    var t = textOf(b);
    if (t) {
      var id = textKind(textStart(b, t));
      if (id) return kindOf(BY_ID[id], ext, t.at, { encoding: t.encoding });
    }
    return null;
  };

  // ------------------------------------------------------------------ names
  var WORDS = /^(FLAC|RAR|TAR|ZIM|MIDI|SQLite|WAV|WebM|WebP|JPEG|GIF)\b/;
  function article(label) {
    if (WORDS.test(label)) return 'a';
    if (/^[aeiou]/i.test(label) || /^[FHLMNRSX][A-Z0-9]/.test(label)) return 'an';
    return 'a';
  }
  K.named = function (k) { return (k.article || article(k.label)) + ' ' + k.label; };
  K.addMediaKinds = function (kinds) {
    for (var id in kinds) (kinds[id].exts || []).forEach(function (e) { if (!MEDIA[e]) MEDIA[e] = kinds[id].label; });
  };
  K.namedExt = function (ext) {
    ext = String(ext || '').toLowerCase();
    if (!ext) return 'a file without an extension';
    var i, r;
    for (i = 0; i < ROWS.length; i++) if (ROWS[i].ext === ext) return K.named(ROWS[i]);
    for (i = 0; i < ROWS.length; i++) { r = ROWS[i]; if (!r.lenient && r.exts.indexOf(ext) >= 0) return K.named(r); }
    if (MEDIA[ext]) return article(MEDIA[ext]) + ' ' + MEDIA[ext];
    return 'a .' + ext + ' file';
  };

  // ------------------------------------------------------------------ cheap checks
  K.check = function (file, kind) {
    var r = BY_ID[kind && kind.id];
    if (!r || !r.check || !file.size) return Promise.resolve([]);
    return read(file, 0, 1 << 20).then(function (head) { return r.check(file, head, kind); });
  };
  /** Small files read whole for a check (fonts, JSON, RTF); bigger ones are not checked. */
  var WHOLE = 32 << 20;
  function whole(file, head) { return file.size <= head.length ? Promise.resolve(head) : file.size <= WHOLE ? file.read(0, file.size) : Promise.resolve(null); }

  function bz2Check(file) {
    // the end-of-stream marker (0x177245385090) at any bit, in the last bytes
    var EOS = [0x17, 0x72, 0x45, 0x38, 0x50, 0x90];
    return read(file, Math.max(0, file.size - 16), 16).then(function (t) {
      function bit(a, i) { return (a[i >> 3] >> (7 - (i & 7))) & 1; }
      outer: for (var o = 0; o + 48 <= t.length * 8; o++) {
        for (var i = 0; i < 48; i++) if (bit(t, o + i) !== bit(EOS, i)) continue outer;
        return [];
      }
      return ['it is cut off: its end is missing'];
    });
  }
  function xzCheck(file) {
    return read(file, Math.max(0, file.size - 4096), 4096).then(function (t) {
      var e = t.length;
      while (e > 0 && t[e - 1] === 0) e--;
      return e >= 2 && t[e - 2] === 0x59 && t[e - 1] === 0x5a ? [] : ['it is cut off: its end is missing'];
    });
  }
  function sevenCheck(file, b) {
    if (b.length < 32) return Promise.resolve(['it is cut off: the last part of its header is missing']);
    var F = root.Flate;
    if (F && F.crc32(b.subarray(12, 32)) !== u32le(b, 8)) return Promise.resolve(['its header is damaged']);
    return Promise.resolve(cut(32 + u64le(b, 12) + u64le(b, 20), file.size));
  }
  function oleCheck(file, b) {
    var shift = u16le(b, 30);
    if (shift !== 9 && shift !== 12) return Promise.resolve(['its header is damaged']);
    var sec = 1 << shift, need = 0;
    function at(id) { if (id < 0xfffffffa) need = Math.max(need, (id + 2) * sec); }
    at(u32le(b, 48));
    var mini = u32le(b, 60); if (u32le(b, 64)) at(mini);
    for (var i = 0; i < 109; i++) at(u32le(b, 76 + 4 * i));
    return Promise.resolve(cut(need, file.size));
  }
  function rtfCheck(file, head) {
    return whole(file, head).then(function (b) {
      if (!b) return [];
      var depth = 0;
      for (var i = 0; i < b.length; i++) {
        var c = b[i];
        if (c === 0x5c) {
          var n = b[i + 1];
          if (n === 0x7b || n === 0x7d || n === 0x5c) { i++; continue; }
          var j = i + 1, w = '';
          while (j < b.length && ((b[j] >= 97 && b[j] <= 122) || (b[j] >= 65 && b[j] <= 90))) w += String.fromCharCode(b[j++]);
          var num = '';
          if (b[j] === 0x2d) num += '-', j++;
          while (j < b.length && b[j] >= 48 && b[j] <= 57) num += String.fromCharCode(b[j++]);
          if (b[j] === 0x20) j++;
          if (w === 'bin' && +num > 0) j += +num;
          i = j - 1;
        } else if (c === 0x7b) depth++;
        else if (c === 0x7d) depth--;
      }
      return depth > 0 ? ['it is cut off: ' + depth + (depth === 1 ? ' group was' : ' groups were') + ' never closed'] : [];
    });
  }
  function jsonCheck(file, head) {
    return whole(file, head).then(function (b) {
      if (!b) return [];
      var s = new TextDecoder().decode(b).replace(/\u0000+$/, ''), stack = 0, inStr = false;
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (inStr) { if (c === 92) i++; else if (c === 34) inStr = false; continue; }
        if (c === 34) inStr = true;
        else if (c === 123 || c === 91) stack++;
        else if (c === 125 || c === 93) stack--;
      }
      if (stack > 0 || inStr) return ['it is cut off: ' + Math.max(1, stack) + (stack === 1 ? ' bracket was' : ' brackets were') + ' never closed'];
      try { JSON.parse(s); return []; } catch (e) { return ['it is not valid JSON']; }
    });
  }
  function peCheck(file, b) {
    var p = peAt(b);
    if (!p) return Promise.resolve([]);
    var n = u16le(b, p + 6), optSize = u16le(b, p + 20), opt = p + 24, magic = u16le(b, opt), need = 0;
    var dirs = magic === 0x20b ? opt + 112 : opt + 96, ndirs = u32le(b, magic === 0x20b ? opt + 108 : opt + 92);
    if (ndirs > 4 && dirs + 40 <= b.length) { var co = u32le(b, dirs + 32), cs = u32le(b, dirs + 36); if (co && cs) need = co + cs; }
    for (var i = 0, s = opt + optSize; i < n && s + 40 <= b.length; i++, s += 40) {
      var raw = u32le(b, s + 16), ptr = u32le(b, s + 20);
      if (raw && ptr) need = Math.max(need, ptr + raw);
    }
    return Promise.resolve(cut(need, file.size));
  }
  function elfCheck(file, b) {
    var is64 = b[4] === 2, le = b[5] === 1;
    function h(o) { return le ? u16le(b, o) : u16be(b, o); }
    function w(o) { return le ? u32le(b, o) : u32be(b, o); }
    function q(o) { return le ? u64le(b, o) : u64be(b, o); }
    var phoff = is64 ? q(32) : w(28), shoff = is64 ? q(40) : w(32);
    var phent = h(is64 ? 54 : 42), phnum = h(is64 ? 56 : 44), shent = h(is64 ? 58 : 46), shnum = h(is64 ? 60 : 48);
    var need = Math.max(shoff ? shoff + shent * shnum : 0, phoff ? phoff + phent * phnum : 0);
    return (phoff + phent * phnum <= b.length ? Promise.resolve(b) : read(file, 0, phoff + phent * phnum)).then(function (x) {
      b = x;
      for (var i = 0; i < phnum && phoff + (i + 1) * phent <= b.length; i++) {
        var o = phoff + i * phent, off = is64 ? q(o + 8) : w(o + 4), sz = is64 ? q(o + 32) : w(o + 16);
        if (sz) need = Math.max(need, off + sz);
      }
      return cut(need, file.size);
    });
  }
  function wasmCheck(file) {
    var pos = 8;
    function next() {
      if (pos === file.size) return Promise.resolve([]);
      return read(file, pos, 11).then(function (h) {
        if (h.length < 2) return ['it is cut off: its last part is incomplete'];
        var size = 0, shift = 0, i = 1;
        for (; i < h.length && i < 6; i++) { size += (h[i] & 127) * Math.pow(2, shift); shift += 7; if (!(h[i] & 128)) break; }
        if (i >= h.length) return ['it is cut off: its last part is incomplete'];
        pos += i + 1 + size;
        if (pos > file.size) return cut(pos, file.size);
        return next();
      });
    }
    return next();
  }
  function fontCheck(file, head) {
    var n = u16be(head, 4), need = 0, t, recs = [];
    for (var i = 0; i < n; i++) {
      t = 12 + 16 * i;
      if (t + 16 > head.length) break;
      recs.push({ tag: str(head, t, 4), sum: u32be(head, t + 4), off: u32be(head, t + 8), len: u32be(head, t + 12) });
      need = Math.max(need, u32be(head, t + 8) + u32be(head, t + 12));
    }
    if (need > file.size) return Promise.resolve(cut(need, file.size));
    return whole(file, head).then(function (b) {
      if (!b) return [];
      for (var r = 0; r < recs.length; r++) {
        var x = recs[r];
        if (x.tag === 'head') continue;
        var s = 0, end = x.off + x.len;
        // the sum of the table as 32-bit words, the last one filled up with zeros
        for (var o = x.off; o < end; o += 4) s = (s + b[o] * 16777216 + (o + 1 < end ? b[o + 1] << 16 : 0) + (o + 2 < end ? b[o + 2] << 8 : 0) + (o + 3 < end ? b[o + 3] : 0)) >>> 0;
        if (s !== x.sum) return ["the '" + x.tag.trim() + "' table is damaged"];
      }
      return [];
    });
  }
  function sqliteCheck(file, b) {
    var ps = u16be(b, 16);
    if (ps === 1) ps = 65536;
    if (!ps || (ps & (ps - 1))) return Promise.resolve(['its header is damaged']);
    var count = u32be(b, 28);
    if (u32be(b, 24) !== u32be(b, 92) || !count) return Promise.resolve(file.size % ps ? ['it is cut off: its last page is incomplete'] : []);
    var have = Math.floor(file.size / ps);
    if (have < count) return Promise.resolve(['it is cut off: ' + (count - have) + ' of its ' + count + ' pages are missing']);
    return Promise.resolve([]);
  }
  function tiffCheck(file, b) {
    var le = b[0] === 0x49;
    if ((le ? u16le(b, 2) : u16be(b, 2)) !== 42) return Promise.resolve([]);
    function h(a, o) { return le ? u16le(a, o) : u16be(a, o); }
    function w(a, o) { return le ? u32le(a, o) : u32be(a, o); }
    var ifd = w(b, 4);
    if (ifd + 2 > file.size) return Promise.resolve(cut(ifd + 2, file.size));
    return read(file, ifd, 2 + 12 * 1024).then(function (d) {
      var n = h(d, 0);
      if (2 + 12 * n > d.length) return cut(ifd + 2 + 12 * n, file.size);
      var tags = {};
      for (var i = 0; i < n; i++) {
        var e = 2 + 12 * i, tag = h(d, e), type = h(d, e + 2), cnt = w(d, e + 4);
        if (tag === 273 || tag === 279 || tag === 324 || tag === 325) tags[tag] = { type: type, cnt: cnt, at: e + 8, off: w(d, e + 8) };
      }
      function values(t) {
        if (!t) return Promise.resolve([]);
        var size = t.type === 3 ? 2 : 4;
        function get(a, o) { var v = []; for (var i = 0; i < t.cnt; i++) v.push(size === 2 ? h(a, o + 2 * i) : w(a, o + 4 * i)); return v; }
        if (t.cnt * size <= 4) return Promise.resolve(get(d, t.at));
        if (t.off + t.cnt * size > file.size) return Promise.resolve(null);
        return read(file, t.off, t.cnt * size).then(function (a) { return get(a, 0); });
      }
      var offT = tags[273] || tags[324], cntT = tags[279] || tags[325];
      return Promise.all([values(offT), values(cntT)]).then(function (v) {
        if (!v[0] || !v[1]) return ['it is cut off: the list of its picture parts is missing'];
        var need = 0;
        for (var i = 0; i < Math.min(v[0].length, v[1].length); i++) need = Math.max(need, v[0][i] + v[1][i]);
        return cut(need, file.size);
      });
    });
  }
  function psdCheck(file, b) {
    var big = u16be(b, 4) === 2, p = 26;
    function len(n) {
      return read(file, p, n).then(function (x) {
        if (x.length < n) return null;
        var v = n === 8 ? u64be(x, 0) : u32be(x, 0);
        p += n + v;
        return v;
      });
    }
    // then the merged picture: not packed (channels × rows × columns × bytes), or packed per row
    // with a table of every row's length in front
    var ch = u16be(b, 12), rows = u32be(b, 14), cols = u32be(b, 18), depth = u16be(b, 22);
    return len(4).then(function (a) { return a === null ? null : len(4); }).then(function (a) { return a === null ? null : len(big ? 8 : 4); }).then(function (a) {
      if (a === null) return ['it is cut off: the last part of its header is missing'];
      return read(file, p, 2).then(function (c) {
        if (c.length < 2) return cut(p + 2, file.size);
        var how = u16be(c, 0), start = p + 2;
        if (how === 0) return cut(start + Math.ceil(ch * rows * cols * depth / 8), file.size);
        if (how !== 1) return [];
        var n = ch * rows, w = big ? 4 : 2;
        if (start + n * w > file.size) return cut(start + n * w, file.size);
        return read(file, start, n * w).then(function (t) {
          var sum = 0;
          for (var i = 0; i < n; i++) sum += w === 4 ? u32be(t, 4 * i) : u16be(t, 2 * i);
          return cut(start + n * w + sum, file.size);
        });
      });
    });
  }
  /** A .pfb: segments (0x80, type, length) one after another up to the end segment (0x80 0x03). */
  function pfbCheck(file, b) {
    if (b[0] !== 0x80) return Promise.resolve([]);
    var pos = 0;
    function next() {
      if (pos + 2 > file.size) return Promise.resolve(['it is cut off: its end is missing']);
      return read(file, pos, 6).then(function (h) {
        if (h[0] !== 0x80) return ['it is damaged: a part of it does not start where it should'];
        if (h[1] === 3) return [];
        if (h.length < 6) return ['it is cut off: its end is missing'];
        pos += 6 + u32le(h, 2);
        if (pos > file.size) return cut(pos, file.size);
        return next();
      });
    }
    return next();
  }
  function midiCheck(file, b) {
    var tracks = u16be(b, 10), pos = 8 + u32be(b, 4), whole = 0;
    function next() {
      if (pos + 8 > file.size || whole >= tracks) return Promise.resolve(whole);
      return read(file, pos, 8).then(function (h) {
        var n = u32be(h, 4);
        if (pos + 8 + n > file.size) { pos = file.size; return whole; }
        if (str(h, 0, 4) === 'MTrk') whole++;
        pos += 8 + n;
        return next();
      });
    }
    return next().then(function (got) {
      return got < tracks ? ['it is cut off: ' + (tracks - got) + ' of its ' + tracks + ' tracks are missing or incomplete'] : [];
    });
  }

  root.RepairKinds = K;
})(typeof self !== 'undefined' ? self : this);
