# BloodCraft 1.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A BloodFlow module that holds a Minecraft setup (any version, any loader, a mod list from Modrinth, CurseForge, loose jars or a modpack) and answers which performance mods and JVM flags suit it and which mods do not fit together.

**Architecture:** Classic scripts, one global per file. Everything that decides something is a pure part without page or network (`Ranges`, `Versions`, `Loaders`, `Jar`, `Check`, `Packs`, `Flags`, `Crash`, `Perf`); `Net` is the only one that talks to the outside and gets handed in. Mods are read in place: from a site only the few kilobytes that describe them, by HTTP ranges.

**Tech Stack:** plain JavaScript (no build step), fflate (already in BloodExtractor) for inflate, Node's test runner, Playwright's Chromium.

**Spec:** docs/superpowers/specs/2026-12-23-bloodcraft-design.md (step 1 of its order)

## Global Constraints

- Branch `bloodcraft` (orphan, SHA-256 repository), worktree `/home/user/bloodcraft`; id `bloodcraft`, name `BloodCraft`, version 1.0.0, `GPL-2.0-only`, author GMWester, `minAppVersion` 1.2.1, permissions `files`, `network`. Not pushed without the user's word.
- Runs in WebKit of iOS 14 and macOS 10.15: no lookbehind in regular expressions, no `Array.prototype.at`, no `structuredClone`, no private fields, no top-level await.
- No code from other servers; the services only give data. Modrinth: at most 300 requests a minute, so ask in bulk (`/v2/projects`, `/v2/version_files`).
- CurseForge's key is the module setting `curseforgeKey`, else the one that comes with the module (`js/key.js`, empty until CurseForge has issued it), and goes only to `api.curseforge.com` and CurseForge's file servers, never into a log, a message or the saved list.
- Every finding says how it is known: `declared` (by the mod), `files` (found in the files), `known` (on the module's list).
- "Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft." in the page and the README.
- Colours only from the theme (`--bf-*`), usable at 360 px, by keyboard and by touch.
- A test never needs the network: answers of the services are kept as small files in `tests/data/`.

## Review Focus

1. No network, or a service that answers with an error: the last lists still work, and the page says what is missing instead of showing an empty list.
2. Sloppy mod descriptions (broken JSON in `mcmod.info`, TOML that is not quite TOML, `${file.jarVersion}`): the mod is still read as far as possible, never dropped without a word.
3. A very big modpack (300 mods, 1 GB zip) on a phone: nothing is read whole that is not needed, the page stays usable, and it can be stopped.
4. The same mod from two sources (Modrinth, CurseForge, a loose jar): one entry, not three.
5. A version or loader changed while mods are being looked up: answers for the old setup never land in the new one.

---

### Task 1: The module's frame, Net and Versions

**Files:** Create `manifest.json`, `index.html`, `style.css`, `glyph.svg`, `icon.svg`, `LICENSE`, `README.md`, `js/net.js`, `js/versions.js`, `tests/harness.mjs`, `tests/versions.test.mjs`, `tests/net.test.mjs`, `tests/data/versions.json` (the real manifest, cut to about 60 entries: the newest 15, 1.21.11, 1.20.5, 1.20.4 with 23w51a and 24w14a between them, 1.14, 18w43b, 18w43a, 1.13.2, 1.12.2, 1.7.10, 1.2.5, 1.2.4, 1.0, b1.7.3, a1.0.4, rd-132211).

**Interfaces — Produces:**
- `Net.create({ fetch, app }) -> net`; `net.json(url, { method, body, headers })`, `net.text(url, opts)` -> Promise; `net.range(url, { headers }) -> Promise<{ size, read(from, to) -> Promise<Uint8Array> }>`; errors are `NetError { status, offline, url }`. At most 6 requests at once; 429 waits for `x-ratelimit-reset` (or 5 s) and tries again, twice.
- `Net.kept(store, key, load, maxAge) -> Promise<{ value, from: 'net' | 'kept', at }>`: the saved copy when younger than maxAge or when loading fails; rejects only without any copy.
- `Versions.parse(manifest) -> [{ id, type: 'release' | 'snapshot' | 'beta' | 'alpha', time, url }]`, newest first.
- `Versions.normal(id, list) -> string`: the version as Fabric writes it for comparisons.
- `Versions.javaByTime(entry) -> number`: 8, 16, 17, 21 or 25, for when the version's own file cannot be read; `Versions.javaOf(details) -> number`.
- `harness.mjs`: `load(...files) -> globals`, `data(name) -> parsed file`.

- [ ] Write the failing tests: `every entry of the manifest is kept and sorted`; `normal`: `1.20.1 -> 1.20.1`, `26.4-rc-1 -> 26.4-rc.1`, `26.4-pre-3 -> 26.4-beta.3`, `26.1-snapshot-1 -> 26.1-alpha.1`, `1.21.11-rc3 -> 1.21.11-rc.3`, `1.14 Pre-Release 1 -> 1.14-rc.1`, `24w14a -> 1.20.5-alpha.24.14.a`, `23w51a -> 1.20.5-alpha.23.51.a`, `b1.7.3 -> 1.0.0-beta.7.3`; `javaByTime`: 1.16.5 → 8, 1.17.1 → 16, 1.20.4 → 17, 1.20.5 → 21, 26.1 → 25; `kept` gives the saved copy without a network and rejects without one; six at once; 429 waits.
- [ ] Run `node --test tests/` in the worktree: they fail (no such file).
- [ ] Implement; the release a weekly snapshot leads to is the earliest release published after it.
- [ ] Tests pass; `node scripts/validate-module.mjs /home/user/bloodcraft` prints OK (from the app repository). Commit.

### Task 2: Ranges

**Files:** Create `js/ranges.js`, `tests/ranges.test.mjs`.

**Interfaces — Produces:** `Ranges.fabric(predicates: string | string[], version) -> boolean` (array: any of them; spaces: all of them); `Ranges.maven(spec, version) -> boolean`; `Ranges.compareFabric(a, b)`, `Ranges.compareMaven(a, b) -> -1 | 0 | 1`; `Ranges.say(spec, style: 'fabric' | 'maven') -> string` ("1.20.1 or newer", "older than 1.8.13", "any version").

- [ ] Failing tests, among them from real mods: fabric `[">=1.21", "<1.21.2"]` is "any of"; `">=1.21 <1.21.2"` is "both"; `~1.20.1` takes 1.20.6 and not 1.21; `^1.2.3`; `1.20.x`; `*`; `<1.8.13` takes `1.8.13-beta.1`; `<1.21-` does not take `1.21-alpha.24.1.a`; build after `+` is ignored; a version that is no semantic version matches `*` and itself only. maven: `[47.1.3,)`, `[1.20.1]`, `[1.0.0,2.0)`, `(1.6.15,)`, `[1.0,2.0),[3.0,)`, `1.21.1` alone and `*` and an empty string allow everything, `[0.0.0-NOT-COMPATIBLE]` allows nothing real; order `1.0-alpha < 1.0-beta < 1.0-rc < 1.0-SNAPSHOT < 1.0 < 1.0-sp`, `1.10 > 1.9`, `1.0 = 1.0.0`, `0.3.31+mc1.20.1 > 0.3.9+mc1.20.1`.
- [ ] Implement `compareMaven` as Maven's ComparableVersion does (tokens at `.`, `-` and between digits and letters; trailing zeros dropped). Tests pass. Commit.

### Task 3: Loaders

**Files:** Create `js/loaders.js`, `tests/loaders.test.mjs`, `tests/data/maven-*.xml` (the real lists, cut).

**Interfaces — Consumes:** `Net.kept`, `Versions`. **Produces:** `Loaders.ALL = [{ id, name, note }]` with Modrinth's ids (`fabric`, `quilt`, `neoforge`, `forge`, `liteloader`, `legacy-fabric`, `babric`, `ornithe`, `rift`, `modloader`, `nilloader`); `Loaders.load(net, store) -> Promise<lists>`; `Loaders.forVersion(entry, lists) -> [{ id, name, builds: [{ version, stable, recommended }] }]` newest build first; `Loaders.best(loader) -> version | null` (recommended, else newest stable, else newest); `Loaders.runs(setupLoader, modLoader, game) -> boolean` (Quilt runs Fabric mods; NeoForge runs Forge mods on 1.20.1 only; Legacy Fabric, Babric and Ornithe read Fabric's format).

- [ ] Failing tests: Forge `1.7.10_pre4-10.12.2.1149-prerelease` belongs to `1.7.10-pre4`, `1.7.10-10.13.4.1614-1.7.10` to 1.7.10; NeoForge `21.0.167` → 1.21, `21.1.268` → 1.21.1, `21.11.48` → 1.21.11, `26.1.0.19-beta` → 26.1, `26.4.1.5-beta` → 26.4.1, `0.25w14craftmine.5-beta` → 25w14craftmine, `26.1.0.0-alpha.1+snapshot-1` → 26.1-snapshot-1, `1.20.1-47.1.106` → 1.20.1; Fabric for 18w43b and newer, not for 18w43a; no loader at all for 1.0; builds sorted by number (`47.4.32` before `47.4.4`); `best` takes the recommended one.
- [ ] Implement; Forge's recommended builds from `files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json`, and without it the newest. The ranges of the old loaders are fixed in the file and checked against Modrinth's data once. Tests pass. Commit.

### Task 4: Reading a mod

**Files:** Create `lib/fflate.js` (copy of BloodExtractor's), `js/hash.js`, `js/zip.js`, `js/toml.js`, `js/classfile.js`, `js/jar.js`, `tests/jar.test.mjs`, `tests/toml.test.mjs`, `tests/make.mjs` (makes small jars for tests).

**Interfaces — Produces:**
- `Zip.open({ size, read }) -> Promise<{ entries: [{ path, size, packed, stored, offset, dir }], find(path), read(entry), text(path) }>`: end of the file first, then only what is asked for; ZIP64; `Zip.source(bytes | Blob | { url, size })`; `Zip.make([{ path, data }]) -> Blob` (stored, for files that are packed already).
- `Hash.sha1(bytes) -> string` and `Hash.sha1Of(source, onProgress) -> Promise<string>` (8 MB at a time; written out, because pages of some web views have no `crypto.subtle`).
- `TOML.parse(text) -> object`: what `mods.toml` files use; a line it cannot read is skipped, not fatal.
- `ClassFile.read(bytes) -> { major, name, annotations: [{ type, values }] }`.
- `Jar.describe(source, name, { deep }) -> Promise<ModFile>`:
  `ModFile = { name, size, kind: 'mod' | 'library' | 'other' | 'broken', loaders: [id], java, mods: [Mod], inside: [ModFile], language, why }`,
  `Mod = { id, name, version, loader, side: 'both' | 'client' | 'server', needs: [Need], breaks: [Need], provides: [{ id, version }] }`,
  `Need = { id, spec, style: 'fabric' | 'maven', optional, side, reason, soft }`.
  A Forge need that is optional with a range the present version misses is a conflict (Forge refuses it): kept as `needs` with `optional: true`, judged by Check.

- [ ] Failing tests with made jars in the shape of the real ones (Sodium's and C2ME's `fabric.mod.json`, Embeddium's and Create's `mods.toml`, Sodium's `neoforge.mods.toml`, BOP's `${file.jarVersion}` with `Implementation-Version` in the manifest, EntityCulling's `mcmod.info`, an old Forge mod with only an `@Mod` annotation: `modid`, `version`, `dependencies = "required-after:Forge@[14.23.5,);required-after:baubles"`, `acceptedMinecraftVersions`, `clientSideOnly`; a jar for both Fabric and NeoForge; jars in jars two deep; a `quilt.mod.json`; broken JSON in `mcmod.info`; a zip cut short is `broken`; a jar without any description is a `library`).
- [ ] A test counts the bytes read from a 20 MB source with one small description: under 300 kB.
- [ ] Implement; `deep` (reading every class for `@Mod`) only for jars without a TOML or JSON description that name FML in their manifest or classes. Tests pass, and `Jar.describe` on the 15 real mods downloaded before gives id, version and needs of each. Commit.

### Task 5: Sites

**Files:** Create `js/sites.js`, `tests/sites.test.mjs`, `tests/data/modrinth-*.json`, `tests/data/curseforge-*.json` (in the documented shape).

**Interfaces — Consumes:** `Net`. **Produces:** `Sites.create({ net, key: () => string }) -> { modrinth, curseforge, search, elsewhere, ... }`; both sites give the same shapes:
- `search({ text, game, loader, filter: 'all' | 'world' | 'performance', from }) -> { total, items: [Project] }`, `Project = { site, id, slug, name, author, summary, icon, downloads, page, side }`
- `files(project, { game, loader }) -> [SiteFile]`, `SiteFile = { site, project, id, name, version, channel: 'release' | 'beta' | 'alpha', time, url | null, size, sha1, needs: [{ project, kind: 'required' | 'optional' | 'incompatible' | 'inside' }], games, loaders }`
- `projects(ids)`, `byHash([{ sha1, fingerprint }]) -> Map`
- `Sites.search(...)`: both at once; a project on both (same name without case, spaces and signs, and one of: same author, same source address) is one item with `also`; one site failing gives the other's results and a note.
- `elsewhere(siteFiles) -> Promise<Map<SiteFile, url>>`: for files CurseForge gives no address for, the same file (SHA-1) on Modrinth, asked for all at once.
- `Sites.newest(files) -> SiteFile | null`: newest release, else newest beta, else newest alpha.
- `Sites.fingerprint(bytes) -> number`: CurseForge's murmur2 (seed 1, bytes 9, 10, 13, 32 left out).

- [ ] Failing tests, with `fingerprint` of `"Hello World\n"` computed by the published algorithm in the test itself. Implement. Tests pass. Commit.

### Task 6: The mod list

**Files:** Create `js/list.js`, `tests/list.test.mjs`.

**Interfaces — Consumes:** `Sites`, `Jar`, `Loaders.runs`. **Produces:** `ModList.create({ sites, describe, store }) -> list`;
`Entry = { key, from: 'modrinth' | 'curseforge' | 'file', project, file, about: ModFile | null, because: key | null, state: 'ok' | 'looking' | 'none' | 'failed', note }`;
`list.entries()`, `list.add(project)`, `list.addFile(source)`, `list.remove(key)` (also what only it needed), `list.setSetup(setup)`, `list.save()`, `list.restore()`, `list.onChange(fn)`, `list.describeAll({ onProgress, stop })`, `list.fetch(key) -> Promise<Blob>` (downloaded, and refused when it is not the file the site described), `list.waiting() -> [{ key, name, page, sha1, size }]` (files only the user can get), `list.offer(source) -> Promise<bool>` (takes a file when it is one of those, by size and SHA-1).

- [ ] Failing tests: a file CurseForge gives no address for comes from Modrinth when the same one is there, and is `waiting` otherwise; `offer` takes the right file under any name and no other; `fetch` refuses a file with another hash; adding brings required projects once, also in circles; removing takes along what nothing else needs; a loose jar whose hash a site knows becomes that project's entry; the same mod id from two sources is one entry; `setSetup` keeps every entry and marks those without a file; an answer that comes after `setSetup` for the old setup is thrown away; `save` and `restore` give the same list, without a key in it. Implement. Tests pass. Commit.

### Task 7: The check

**Files:** Create `js/known.js`, `js/check.js`, `tests/check.test.mjs`.

**Interfaces — Consumes:** `Ranges`, `Versions.normal`, `Loaders.runs`, `ModFile`. **Produces:** `Check.run({ game, normal, loader, build, java }, files: [{ key, about, games, loaders }]) -> [Finding]`, `Finding = { level: 'stop' | 'warn' | 'note', kind, keys, text, fix, how: 'declared' | 'files' | 'known' }`, worst first, each conflict once; kinds `loader`, `game`, `java`, `build`, `missing`, `needs`, `twice`, `breaks`, `known`, `broken`, `nomod`, `side`. `Known.conflicts = [{ a, b, text }]`, `Known.roles` (Task 9).

- [ ] Failing tests for every kind, each with one that must not be reported: Fabric mod on Forge, but not with Sinytra Connector (`connector`, `connectormod`); a need met by a jar inside another; a need met by `provides`; Forge's optional need with a range the present version misses; needs of side CLIENT; a `soft` conflict is a warning; `minecraft`, `java`, `fabricloader`, `forge`, `neoforge`, `quilt_loader`, `mixinextras` are the setup's own; `fabric` and `fabric-api` are the same; a language (`kotlinforforge`) nobody brings; Sodium with Embeddium reported once although both say it.
- [ ] Implement. Then run it on the five real modpacks downloaded before (Fabulously Optimized, Zombie Invade 100 Days, Sodium Plus, Legacy Minecraft, Optimized FPS 1.12.2), which work as they are: every `stop` there is looked at one by one and is either right or a mistake to fix. Commit.

### Task 8: Modpacks and crash reports

**Files:** Create `js/packs.js`, `js/crash.js`, `tests/packs.test.mjs`, `tests/crash.test.mjs`, `tests/data/crash-*.txt`.

**Interfaces — Produces:**
- `Packs.read(zip) -> Promise<{ kind: 'mrpack' | 'curseforge' | 'instance' | 'folder', name, game, loader, build, files: [{ path, url, sha1, size, side, project, file }], jars: [{ path, entry }], reports: [{ path, entry }], notes }>`; without a stated version or loader: the ones most of the jars name.
- `Packs.make({ name, game, loader, build, entries }) -> Blob` (`.mrpack`, loose jars in `overrides/mods`).
- `Crash.read(text) -> { kind: 'report' | 'log' | 'incompatible' | null, cause, game, loader, java, memory, mods: [{ id, version, file }], suspects: [{ id | file | package, why, line, sure }], missing: [{ id, by, spec }] }`; `Crash.match(report, files) -> [{ key, why, line, sure }]`, most likely first.

- [ ] Failing tests: the four kinds of pack (made small), a zip of jars without a word about the version; round trip `make` → `read`; reports: Fabric's "Incompatible mods found", Forge's "Missing or unsupported mandatory dependencies", a frame naming its jar (`~[create-1.20.1-0.5.1.f.jar%23182!/:0.5.1.f]`), `Mixin apply for mod …`, a `handler$zza000$modid$name` frame, "Suspected Mods", OutOfMemoryError, UnsupportedClassVersionError with the Java it needs, a crash in the game's own code without a suspect says so.
- [ ] Implement. The real `.mrpack` files are read right. Commit.

### Task 9: Performance mods and JVM flags

**Files:** Create `js/perf.js`, `js/flags.js`; extend `js/known.js` (`Known.roles = [{ role, name, mods: [{ slug, id, note }] }]`, best first); `tests/perf.test.mjs`, `tests/flags.test.mjs`, `tests/flags-real.mjs`.

**Interfaces — Produces:** `Perf.set(found: [Project with file], check) -> { take: [{ project, role, why }], left: [{ project, why }] }`; `Flags.make({ java, side: 'client' | 'server', memory (MB), cores, mods, game }) -> { heap (MB), flags: [{ flag, why }], line, notes }`.

- [ ] Failing tests: one mod per role, the best that has a file; one that `Check` finds in conflict with an earlier one is left out with the reason; heap never above half of the memory for playing (three quarters for a server) and never under 1 GB; ZGC only from Java 21 with at least 8 cores and 6 GB of heap; `ZGenerational` only for 21 and 22; compact headers only from 25; Java 8 gets no flag it does not know.
- [ ] `tests/flags-real.mjs`: every combination the function can give (java × side × memory × cores) is started as `java <flags> -version` with Java 8, 17, 21 and 25 from Ubuntu's packages, and neither fails nor warns.
- [ ] Every slug in `Known.roles` exists on Modrinth and has the category "optimization" or a note why it is there. Commit.

### Task 10: The page

**Files:** `index.html`, `style.css`, `js/app.js`, `js/ui-setup.js`, `js/ui-mods.js`, `js/ui-perf.js`, `js/ui-check.js`; `scratchpad/bc-ui/check.mjs` (page check).

Top bar: version, loader, build; tabs Mods, Performance, Check. From 900 px the Mods page shows search and list side by side.

- [ ] Setup: pickers with a search field and groups; loaders of the chosen version; "last list from <date>" without a network.
- [ ] Mods: search with filter, rows with add; the list with state, reason ("needed by …") and remove; Add files (jar, zip, mrpack), dropping, `files.onOpen`; Save (folder, zip, mrpack); without a CurseForge key one line that leads to the setting; files only the user can get: "Open their pages", then the Downloads folder is looked at every two seconds (computers: picked once and remembered) until all are there.
- [ ] Performance: the set with "Add the set", all others by downloads, 50 at a time; flags with memory, cores, playing or server, each with its reason; Copy.
- [ ] Check: progress and Stop; findings grouped by level, with buttons for the fix (add what is missing, remove, take another version); a place for a crash report; "nothing found" says what was looked at.
- [ ] The page check drives all of it in Chromium at 360 px and 1280 px with made answers, then once with the real services. Commit.

### Task 11: Ready to publish

- [ ] README, the module's entry for AI_GUIDE.md, `validate-module.mjs` OK, the whole suite, the page check, and one run in the real app on Linux (install from the folder, open a real `.mrpack`, check it, save the list).
- [ ] Read the whole diff once more as a stranger; fix what is found. Report to the user; ask before publishing.
