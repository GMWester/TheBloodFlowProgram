# Blood Media Multi File (.bmmf), version 1

BloodFlow's own container for moving pictures and sound. It is **modular**: the tracks a file
holds decide what it is — a video with several sound and subtitle tracks, sound alone with synced
lyrics, an audiobook with chapters, music with separate stems. It is **lossless**: packets are
stored exactly as they came, and everything that compresses is compressed. Every chunk carries a
CRC-32, so damage is found and everything else still reads; a recording that stopped before it was
finished is readable up to its last complete cluster.

Reference implementation: `lib/bmmf.js` (BloodExtractor, also copied into the modules that read
.bmmf). MIME type `application/x-bmmf`, extension `.bmmf`.

## Layout

All numbers are little-endian unless said otherwise.

```
signature   89 42 4D 4D 46 0D 0A 1A     ("\x89BMMF\r\n\x1a": a text-mode transfer or a 7-bit
                                          channel breaks it, so damage of that kind is noticed)
chunk*      HEAD, then ATCH* (attachments), PICT? (poster), CLST* (clusters), INDX, META, END
```

### Chunks

```
type      4 bytes   ASCII
flags     1 byte    1 = the payload is compressed, 2 = critical (a reader that does not know the
                    type must stop), 4 = a copy of an earlier chunk
method    1 byte    compression of the payload: 0 none, 1 zlib (deflate), 2 LZMA ("alone" format)
reserved  2 bytes   0
size      8 bytes   size of the payload as stored
payload   size bytes
crc32     4 bytes   CRC-32 (as in PNG/zlib) over the 16-byte header and the stored payload
```

Readers skip chunk types they do not know unless the critical flag is set; they stop reading at an
unknown critical chunk. A new critical chunk type always comes with a higher `minReader`.

| Type | Contents |
| --- | --- |
| `HEAD` | (critical) JSON, usually compressed: see below. Always the first chunk. |
| `ATCH` | One attachment's bytes (a font, a cover picture, any file); compressed when that helps. Its name, type and place are in the head's `attachments`. |
| `PICT` | The poster picture: its MIME type, a 0 byte, then the picture (PNG, JPEG or WebP). |
| `CLST` | A cluster of packets from any tracks, in time order (see below). |
| `INDX` | (zlib) Where every cluster is: LEB128 numbers: the count, then per cluster: chunk position minus the previous one, start time minus the previous one (signed), packet count, number of tracks with key packets in it, those track numbers. |
| `META` | JSON: values that are only known at the end (`duration`, `packets`, `modified`) and later edits (`title`, `chapters`, `tags`, `bookmarks`); they override the head. |
| `END ` | (critical) 16 bytes: position of `INDX` (8), position of `META` (8). The last chunk of a finished file. |

A file without `END ` (a recording that stopped) is read by walking the chunks from the head; a
cluster whose CRC fails at the end is left out.

### The head

```jsonc
{
  "format": "bmmf", "version": 1, "minReader": 1,       // readers older than minReader refuse
  "kind": "video" | "sound" | "subtitles" | "empty",     // from the tracks
  "created": "ISO time", "modified": "ISO time", "writer": "BloodExtractor",
  "title": "…", "duration": 123.4 /* seconds */, "timestampScale": 1000000 /* ns per tick */,
  "tracks": [{
    "index": 0, "number": 1, "uid": 123, "type": "video" | "audio" | "subtitle" | "other",
    "codecId": "V_MPEG4/ISO/AVC",                         // Matroska codec ids
    "codecPrivate": "base64",                             // the codec's own setup bytes
    "name": "…", "language": "eng" /* ISO 639-2 or BCP 47 */,
    "flags": { "enabled", "default", "forced", "hearingImpaired", "visualImpaired", "descriptions",
               "original", "commentary",                  // as in Matroska
               "lyrics",                                  // subtitles that are a song's words
               "stem": "vocals" | "instrumental" | "drums" | "bass" | "other" },  // part of a piece of music
    "defaultDuration": 0 /* ns */, "codecDelay": 0, "seekPreRoll": 0,
    "video": { "width", "height", "displayWidth", "displayHeight", "interlaced", "stereoMode", "alphaMode" },
    "audio": { "rate", "channels", "bitDepth" },
    "lossless": { … },                                    // how a stream was packed, when it was
    "matroska": "base64"                                  // the track's Matroska TrackEntry, when it came from one
  }],
  "attachments": [{ "name", "mime", "description", "uid", "size", "role": "font" | "cover" | "file", "at": /* where its ATCH chunk starts, counted from the end of the HEAD chunk */ }],
  "chapters": { "editions": [{ "uid", "hidden", "default", "ordered",
                "chapters": [{ "uid", "title", "titles": [{ "title", "language" }], "start", "end" /* s */, "hidden", "enabled", "chapters": [/* nested */] }] }] },
  "tags": [{ "target": null | { "trackUid", "chapterUid", "editionUid", "attachmentUid", "type" }, "values": { "ARTIST": "…" } }],
  "bookmarks": [{ "time", "title", "note" }],
  "matroska": { "info": "base64", "chapters": "base64", "tags": "base64", "attachments": true }
}
```

Codecs are named with Matroska codec ids (`V_MPEG4/ISO/AVC`, `V_VP9`, `V_AV1`, `V_FFV1`,
`A_AAC`, `A_OPUS`, `A_FLAC`, `S_TEXT/UTF8`, `S_TEXT/ASS`, `S_TEXT/WEBVTT`, `S_HDMV/PGS` …) with
their usual codec private data, so a .bmmf can always be shown to players as a Matroska stream
(`BMMF.matroskaView`) and turned back into the exact same Matroska packets. The `matroska` fields
keep the original Matroska elements of a file that came from one, so nothing of it is lost.

### Clusters

The payload of a `CLST` chunk:

```
method    LEB128    compression of the table (1 = zlib)
size      LEB128    size of the table as stored
table     (compressed) LEB128 numbers; "s" = signed (zig-zag):
            version (1), start time (s, ticks), packet count, stream count,
            per stream: track (s, -1 = several tracks stored as they are), method (0 none, 1 zlib),
                        size unpacked, size stored
            per packet: track, time - start (s), flags, size, stream,
                        [duration]                      when flags & 512
                        [count, references (s)…]        when flags & 64
                        [discard padding (s, ns)]       when flags & 128
                        [count, (id, size, bytes)…]     when flags & 256 (block additions)
streams   the streams' bytes, one after another
```

Packet flags: 1 key frame, 2 invisible, 4 discardable, 8 from a Matroska BlockGroup (with
duration or references), 16/32 Matroska lacing (the block's lacing bits shifted left by 3),
64 references, 128 discard padding, 256 block additions, 512 duration. Times are in ticks of
`timestampScale` nanoseconds. The streams follow the table in order; a packet's bytes are found by
unpacking its stream and skipping the earlier packets of that stream.

Packets of a track are stored as they are, or deflated together per cluster when that saves more
than 2 % (text subtitles always). Writers start a cluster at a video key frame about every two
seconds, so players can jump.

## Lossless packing

A .bmmf never re-encodes anything with loss. BloodExtractor packs pictures and sound that are
uncompressed or already lossless (raw video, PNG/QuickTime Animation, HuffYUV, Ut Video, FFV1;
PCM, FLAC, ALAC, WavPack, TTA …) with the smallest of FFV1, lossless H.264 and lossless VP9
(video) or FLAC (level 12), WavPack (level 8) and TTA (sound). Each is tried on a sample and used
only when it decodes to exactly the same pixels or samples (one MD5 over the whole decoded
sample), makes the stream smaller than it already is, and would pack the whole stream in reasonable
time on the device (two minutes, or the stream's own length if that is longer, judged by the speed
of the trial). Streams that are already compressed with loss (H.264, HEVC, AAC, Opus …) are kept bit
for bit: compressing them again could only lose quality or make them bigger.

## Versions

Readers must refuse a file whose `minReader` is higher than the version they implement. New
versions may add chunk types (non-critical ones are skipped by older readers), head fields
(ignored by older readers) and packet flags above 512 (a reader seeing unknown flag bits, or a
cluster table version other than 1, must refuse the cluster).
