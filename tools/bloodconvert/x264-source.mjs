// x264 for BloodConvert's FFmpeg: the commit upstream pins, from wherever an archive of it can be had.
//
// Upstream (p2r3/convert) pins x264 as code.videolan.org's archive of one commit, by the hash of its
// bytes. On 2026-12-18 that server stopped handing the archive to automated downloads: the build's
// own download got other bytes (and the build stopped on the hash), Node's fetch got 406. GitHub's
// mirror of x264 gives the same archive byte for byte (both are git's archives of that commit). So
// the archive is fetched here, from VideoLAN or else from the mirror, and handed to the build: it is
// written to the build's download folder, which the build reads before downloading and checks
// against the recipe's hash, so the build never downloads x264 itself. Bytes with another hash
// (should a server make the archive again differently) are used only when they are an archive git
// made of the pinned commit (git writes the commit id into every archive it makes); the recipe then
// gets their hash and the URL they came from.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ENTRY = /name: "x264",\s*url: "(https:\/\/code\.videolan\.org\/videolan\/x264\/-\/archive\/([0-9a-f]{40})\/[^"]+\.tar\.gz)",\s*hash: \["sha256", "([0-9a-f]{64})"\]/;

/** The commit id git wrote into a .tar.gz it made (its pax global header), or null. */
export function archiveCommit(gz) {
  const tar = zlib.gunzipSync(gz);
  if (tar.length < 1024 || tar[156] !== 0x67) return null; // git's archives start with a pax global header ('g')
  const size = parseInt(tar.subarray(124, 136).toString('latin1').replace(/\0[\s\S]*$/, '').trim(), 8);
  const body = tar.subarray(512, 512 + size).toString('latin1');
  const m = /(?:^|\n)\d+ comment=([0-9a-f]{40})\n/.exec(body);
  return m ? m[1] : null;
}

/**
 * Makes the x264 requirement in <root>/recipe/ffmpeg/requirements.config.ts buildable, and puts the
 * archive in the build's download folder. When no archive of the pinned commit can be had, it warns
 * and leaves the recipe as upstream has it: the build checks the pinned hash itself, so nothing
 * unchecked is ever built, and an FFmpeg from the workflow's cache needs no x264 at all.
 * -> { changed, note }
 */
export async function fixX264(root, { fetch = globalThis.fetch, warn = () => {} } = {}) {
  const rel = 'recipe/ffmpeg/requirements.config.ts', file = path.join(root, rel);
  const text = fs.readFileSync(file, 'utf8'), m = ENTRY.exec(text);
  if (!m) { warn(`${rel}: x264 is not pinned the way this patch knows, left as it is`); return { changed: false }; }
  const [entry, url, commit, pinned] = m;
  let got = null;
  for (const u of [url, `https://github.com/mirror/x264/archive/${commit}.tar.gz`]) {
    try {
      const res = await fetch(u);
      if (!res.ok) { warn(`x264: ${u} answered ${res.status}`); continue; }
      const bytes = Buffer.from(await res.arrayBuffer()), sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      if (sha256 === pinned) { got = { url, bytes, sha256 }; break; }
      const c = archiveCommit(bytes);
      if (c === commit) { got = { url: u, bytes, sha256 }; break; }
      warn(`x264: ${u} is ${c ? 'commit ' + c : 'not an archive git made'}, not ${commit}`);
    } catch (e) {
      warn(`x264: ${u}: ${e.message}`);
    }
  }
  if (!got) {
    warn(`x264: no archive of commit ${commit} could be fetched and checked, left as upstream pins it`);
    return { changed: false };
  }
  const dir = path.join(root, '.cache/convert-build/downloads');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, got.sha256), got.bytes);
  if (got.sha256 === pinned) return { changed: false };
  fs.writeFileSync(file, text.replace(entry, entry.replace(url, got.url).replace(pinned, got.sha256)));
  const note = `x264: the archive of commit ${commit} now has sha256 ${got.sha256} (upstream pinned ${pinned}); it is that commit (checked), used from ${got.url}`;
  warn(note);
  return { changed: true, note };
}
