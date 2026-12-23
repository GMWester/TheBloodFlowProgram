# BloodCraft 1.1: the crash test and the 2D seed map — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** BloodCraft starts the real Minecraft server with the user's setup: it finds the mods that crash it, and it shows the world a seed gives as a map.

**Architecture:** `server.js` turns a setup into a server folder in the module's files, `running.js` runs it through `BloodFlow.java` and says what became of it. `trial.js` is the crash test, pure logic over "start with these mods". A Java agent of our own (`helper/`, delivered as `lib/helper.jar`) finds the game's functions in the running server by names `names.js` works out beforehand, takes orders as lines and writes tiles as files. `world.js` orders and keeps tiles, `map.js` draws and moves them, `ui-world.js` is the page.

**Tech Stack:** plain classic scripts (ES2020), canvas, Java 8 bytecode without libraries, `node --test`, real servers of all four loaders.

**Spec:** `docs/superpowers/specs/2026-12-23-bloodcraft-world-design.md`; the measurements in "Result of the trial" decide where it left room. Needs BloodFlow 1.3 (`BloodFlow.java`).

## Global Constraints

- Works on the local branch `bloodcraft` (worktree `/home/user/bloodcraft`); nothing is pushed there before GMWester says so.
- Module rules of AI_GUIDE.md; the code style of 1.0: classic scripts, one global per file, no lookbehind, `.at()`, `structuredClone`, private fields, top-level await; no CDN code; GPL-2.0-only; texts from outside are only ever set as text.
- Before the first server the page names everything that is downloaded with its size, and the user accepts Minecraft's EULA (link `https://aka.ms/MinecraftEULA`); nothing is downloaded before.
- On BloodFlow before 1.3, on phones and in a browser the pages say what is missing; everything of 1.0 keeps working there (`minAppVersion` stays 1.2.1).
- The server listens on 127.0.0.1 only and lets nobody in (`white-list`, `enforce-whitelist`, `online-mode=false`, a free port). Memory by the rules of the Performance page.
- Mods only for players are left out and listed as not tested, with the reason.
- What comes from the generator and what comes from finished land look different; where neither is there the map is empty.
- The map works from 1.14.4 on; the crash test wherever a server of Fabric, Quilt, Forge, NeoForge or the plain game can be installed. Other loaders: the page says that it cannot start them.
- The helper opens no port, keeps to the module's folder and changes nothing in the game.
- Files of the module's folder: letters, digits, `. _ - /` and blanks only; paths relative to the server's folder, in ASCII.

## Review Focus

1. A mod whose file nobody may download, or that has none for this version: it is named as not tested and the test goes on without it and what needs it (Task 5).
2. BloodCraft closed or the network gone in the middle of preparing: the next start goes on where it stopped and trusts no half file (Task 3).
3. A server that neither starts nor ends, or a log of thousands of lines a second: called stuck after ten minutes without anything new; the page stays quick (Task 4).
4. Panning and zooming faster than tiles come: only what is on screen is asked for, no picture of another seed, dimension or zoom shows up (Task 6).
5. A second window, or World and crash test at the same time, with the same setup: the second one says that the first one uses it (Task 4).

---

### Task 1: The names of the game's functions

**Files:** Create `js/names.js`, `tests/names.test.mjs`, `tests/names-real.mjs` (all real versions; by hand)

**Interfaces — Produces:**
- `Names.kind({ entry, details, loader }) -> 'official' | 'scrambled' | 'intermediary' | 'srg' | null` (null: older than 1.14.4). `official`: 26.1 and newer, NeoForge from 1.20.2, Forge from 1.20.6. `srg`: older Forge, NeoForge for 1.20.1.
- `Names.lists(kind, entry, details) -> Promise<[{ id: 'mojang' | 'tiny' | 'tsrg', url, inside }]>` (`inside`: the file in the zip); `Names.table(kind, { mojang, tiny, tsrg }) -> string`: one line per form, `key TAB class TAB member TAB parameter types` (`-` for a field, `<init>` for a constructor), several lines per key, best first.
- `Names.WANT`: `[key, class, member, params?, type?]` with Mojang's names.

- [ ] Tests with cut-down real lists: a method the class only inherits is named after the class that declares it first; two methods of one name differ by what they return; a constructor stays; SRG classes of 1.16.5 have MCP's class names; a key without any name is left out.
- [ ] `names-real.mjs`: for every release from 1.14.4 on (and kinds `scrambled`, `intermediary`, `srg`, `official`) every key the helper cannot do without has a name, and for `scrambled`/`official` the class file in the real server has that member with those parameters.
- [ ] Commit.

### Task 2: The helper

**Files:** Create `helper/src/bloodcraft/{Helper,Names,Game,Rough,Land,Structures,Json}.java`, `helper/build.sh`, `lib/helper.jar`, `helper/README.md`; tests `helper/test/run.py` (real servers, by hand)

**Interfaces — Produces:** started as `-javaagent:../../lib/helper.jar=<folder with names.txt>`. Orders on the server's input, answers on its output, one line each:

```
@bc <n> dims                                   -> @bc <n> ok [{"id","min","max","sea","roof","spawn":[x,y,z]|null}]
@bc <n> rough <dim> <step> <tx> <tz> <every> <file> -> @bc <n> ok {"ms"}      128 x 128 points, one every <step> blocks; every: only each n-th is worked out
@bc <n> place <dim> <x> <z>                    -> @bc <n> ok {"biome","ground","surface","block"|null}
@bc <n> land <dim> <cx> <cz> <file>            -> @bc <n> ok {"ms"}           8 x 8 chunks, made if they are not there
@bc <n> structures <dim> <cx0> <cz0> <cx1> <cz1> -> @bc <n> ok [{"id","x","z"}]
@bc <n> cancel <m>
@bc * up {"game","helper","can":["rough","land","structures"]}   once the levels are there
@bc * biome {"id","water","grass","foliage","temperature","downfall","tags":[]}   when a biome is met for the first time
@bc <n> error <text>
```

Files (little endian): `BCR1`, i32 step, i32 n, i32 names, each u16 length + UTF-8; n·n u16 biome; (n+1)·(n+1) i16 ground. `BCL1`, i32 n (128), i32 colours, each u32 RGB; n·n u8 colour; n·n u8 depth of water; (n+1)·(n+1) i16 height. Written under another name first, then renamed.

- [ ] Heights of `rough`: the depth of the climate sample where there is one (from 1.18), corrected on a grid of every 32nd point by the exact ground (density search, else `getFirstFreeHeight`), else the game's function on every 8th point; no heights in dimensions with a roof.
- [ ] `land` through forceload tickets given and taken back by commands on the server's thread; colours as the game's own maps have them (`getMapColor`), water with its depth.
- [ ] `structures`: the places the game itself would try (`ChunkGeneratorStructureState` from 1.19.3, the older forms before), each asked from the game up to the step "structure starts"; without those names, all chunks when they are at most 4,096.
- [ ] `helper/test/run.py <server…>`: the servers of the trial and 1.14.4, 1.18.2, 1.19.2, 26.2, 26.3: biomes the same as in the finished land at 99.5 % or more, ground off by at most 1 in the middle and 4 for 9 of 10 (from 1.18), every structure start in the finished chunks is in the answer and no other.
- [ ] Commit with the jar.

### Task 3: A server for a setup

**Files:** Create `js/server.js`, `tests/server.test.mjs`

**Interfaces — Consumes:** `BloodFlow.files.download(name, url, { sha1 })`, `.move`, `.list`, `BloodFlow.java`. **Produces:**
- `Server.possible({ game, loader }) -> { ok, why }`; `Server.recipe({ entry, details, loader, build, meta }) -> { dir, files: [{ path, url, sha1, size }], install: null | { jar, args, done: [path] }, start: (installed files) => [args] }`
- `Server.create({ files, java, net, fetchMod, hosts }) -> { needs(setup, mods) -> { java, bytes, parts: [{ what, bytes }] }, prepare(setup, mods, { onProgress, stop }) -> { dir, java, args, left: [{ mod, why }] }, mods(dir, names) }`: `mods` puts exactly these jars into `mods/`, the others wait in `mods-off/`.
- `Server.properties({ seed, type, port }) -> text`, `Server.safe(name) -> name`

- [ ] Tests: recipes of all four loaders and the plain game from recorded lists; a file that is there with the right size is not fetched again, one without its mark is; an installer runs once; what is left out and why; safe names stay different from each other; the properties let nobody in.
- [ ] Commit.

### Task 4: A running server

**Files:** Create `js/running.js`, `tests/running.test.mjs`

**Interfaces — Produces:** `Running.start({ java, files, dir, args, helper, stuckAfter }) -> { state: 'starting' | 'up' | 'ended', onChange, onLine, order(text) -> Promise<answer>, command(text), stop(), result: Promise<{ up, crashed, asked, stuck, seconds, report: text | null, tail: [lines] }> }`; `Running.busy(dir)`.

- [ ] Tests with a stand-in for Java that plays back recorded logs of real servers (up, crash at start, crash while making land, stuck, refused mods, an end without a word): up is recognised for every version's words; the crash report's file is read, else the log's last part; `stop` asks politely first and ends it after ten seconds; orders find their answers, an error rejects, the end rejects what is open; ten thousand lines take less than 50 ms; one server per folder.
- [ ] Commit.

### Task 5: The crash test

**Files:** Create `js/trial.js`, `tests/trial.test.mjs`; modify `js/ui-check.js`, `index.html`, `style.css`

**Interfaces — Consumes:** `Crash.read`, `Crash.match`, Tasks 3 and 4. **Produces:** `Trial.run({ mods: [{ key, name, needs: [keys] }], start(keys) -> Promise<{ up, why, suspects: [{ key, line, sure }], report }>, onStep, stop, before }) -> { culprits: [{ keys, line, how: 'named' | 'found', together }], left: [keys], starts, up, stopped }`; the steps so far are plain data and `before` goes on from them.

- [ ] Tests over made-up mod sets with planted faults (thousands, random): alone, in pairs, two at once, needing others, misleading suspects: every culprit is found, nobody innocent is accused, what a culprit's removal takes along is named as such, the number of starts stays under `suspects + 2·log2(mods) + 8` for one fault; stop and go on; a fault that does not come back is called so.
- [ ] Made for it: three small mods for Fabric and NeoForge (`tests/mods/`): crashes at start, while making land, only together with another; the real servers find them.
- [ ] The Check page: what it needs, EULA, every start with its result, the culprits with their line, "Leave them out" (takes them from the list), "Try each alone".
- [ ] Commit.

### Task 6: The World page

**Files:** Create `js/world.js`, `js/map.js`, `js/ui-world.js`, `tests/world.test.mjs`, `tests/map.test.mjs`; modify `index.html`, `style.css`, `js/start.js`, `js/app.js` (tab), icons

**Interfaces — Consumes:** Tasks 1 to 4. **Produces:** `World.create({ running, files, dir }) -> { dims, tile(layer, dim, step, tx, tz), want(list), onTile, place, structures, size(), empty() }`; `GameMap.create(canvas, { source, onPlace, onMove }) -> { go(x, z, zoom), dim(id), set… }`; `World.paint(tile, biomes) -> ImageData`, `World.colour(biome) -> [r, g, b]`, `World.seed(text) -> string` (the game's own rule: a number, else `String.hashCode`).

- [ ] Tests: the seed rule against Java's; which tiles a view needs, nearest to the middle first, the coarse pass before the fine one; answers for a view that is gone are kept but not drawn; colours of every biome of the game and of ones made up; shading does not break at tile borders; zoom keeps the point under the cursor; keys, wheel, drag and pinch.
- [ ] The page: seed (typed or random), kind of world, dimension, coordinates, filter of structures, details of a place with "Copy /tp", room taken and "Empty".
- [ ] Commit.

### Task 7: Everything together

- [ ] In the real app with real packs on this computer: Fabric, NeoForge, Forge, Quilt; crash test and map; closing in the middle; looks on wide, narrow, dark and light.
- [ ] README, AI_GUIDE catalog text (for the time of publishing), `THIRD_PARTY.md`, version 1.1.0, validator, package; final review; a copy for GMWester. Publishing waits for the word: the app first, then the module.
