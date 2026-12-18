// x264 for BloodConvert's FFmpeg: the commit upstream pins, whatever bytes its archive has today.
//
// Upstream (p2r3/convert) pins x264 as code.videolan.org's archive of one commit, with the hash of
// the bytes the server gave then. GitLab makes such archives again from time to time (2026-12:
// other bytes, the same commit), and the build stops on the hash. When the pinned hash no longer
// matches, the archive is checked to be that commit (git writes the commit id into every archive it
// makes) and handed to the build under its new hash: it is written to the build's download folder,
// where the build takes it from before downloading, so the build uses exactly these bytes.
// GitHub's mirror of x264 is tried when VideoLAN's server does not answer.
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
