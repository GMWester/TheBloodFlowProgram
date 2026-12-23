# BloodCraft step 2: the real game answers (crash test and 2D seed map)

Technical design for step 2 of [the BloodCraft design](2026-12-23-bloodcraft-design.md), which GMWester approved on
2026-12-23. Needs **BloodFlow 1.3** (the app can run Java for a module) and gives **BloodCraft 1.1**. Points marked
*(my call)* were not discussed. Approved by GMWester on
2026-12-23 ("Build & accept EULA").

## Intent

BloodCraft 1.0 judges a setup by what is written in its files. Step 2 lets the real game speak: the server of that
version, with that loader and those mods, starts on the user's own computer. It shows which mods really crash it, and it
draws the world a seed gives with exactly this setup, mods that make their world with code included.

## Goals

- **Test for real:** one press; at the end a list of the mods that crash the server, alone or together, each with the
  line that shows it, and the mods that were not tested and why.
- **World, 2D:** a seed, a dimension, a map to move and zoom. A rough picture of a large area within seconds after the
  server is up, real blocks where one looks closer. Structures, coordinates, details of a place.
- The user needs to install nothing. Everything that is downloaded is named with its size before it starts.
- Closing BloodCraft, its window or BloodFlow ends everything it started, also when BloodFlow crashes.

## Non-goals

- 3D (step 3), phones (step 4). Playing on the server, or letting others join it.
- The quick map for versions before 1.14.4. They come later, first Forge 1.7.10 to 1.12.2 *(my call)*; the crash test works
  for them wherever a server of the loader can be installed.
- A sandbox for mods. They are programs and can do what the user can do, as when one plays with them. The app says so.

## Anti-goals

- A module that starts programs without the user knowing, or that keeps them running after it was closed.
- A picture that looks right and is not. What comes from the generator and what comes from finished land look different,
  and where neither is there yet the map is empty.

## Approaches to the map

| | How | Good | Bad |
|---|---|---|---|
| A *(picked)* | A small helper inside the running server asks the game's own generator for biome and height at any place, and has real land made only where one looks closer | Rough map of any area in seconds; exact, since it is the game with its mods that answers | A helper to write and to keep fitting: three forms each for biome and height from 1.14.4 to 26.4.1 (looked up in Mojang's name lists) |
| B | The server makes all the land, BloodCraft reads its saved files | No helper; works from 1.13.1 on | Minutes before anything shows, gigabytes for a large area |
| C | [BlueMap](https://modrinth.com/plugin/bluemap) (MIT, 1.13 to 26.4.1) draws the saved world | Ready-made, in 3D as well, with the mods' textures | Needs the finished land of B first; slow for a first look. **The candidate for step 3** |

B stays as the way out where the helper does not fit, and as the judge in the tests: what A says is compared with the land
the server saves.

The first task of the plan measures A and B on real servers. If A is not at least ten times faster to a first picture of
4,000 × 4,000 blocks, the plan goes back to this table.

### Result of the trial (2026-12-23, 4 cores, seed 8675309)

A it is: about a thousand times faster, and ready before the server has finished starting.

| Setup | Level there after | 4,096 × 4,096, a point every 16 | The same by B | Biome the same as in the finished land | Ground off by (middle / 9 of 10) |
|---|---|---|---|---|---|
| 26.4.1 vanilla | 8.8 s | 1.0 s | about 30 min (37 chunks/s) | 6,391 of 6,400 | 3 / 9 |
| 1.21.1 vanilla | 7.2 s | 1.0 s | about 32 min (33 chunks/s) | 18,492 of 18,496 | 3 / 11 |
| 1.21.1 Fabric, Terralith, Tectonic | 12.2 s | 2.9 s | about 95 min (11 chunks/s) | 6,510 of 6,512 | 2 / 12 |
| 1.21.1 NeoForge, Biomes O' Plenty | 14.8 s | 1.3 s | about 80 min (13 chunks/s) | 6,398 of 6,400 | 2 / 7 |
| 1.20.1 Forge, Biomes O' Plenty | works | works | | not compared | |
| 1.16.5 vanilla | 7.4 s | 12.5 s | about 28 min (37 chunks/s) | names not read yet | 1 / 6 |

What it changed in the design:

- **Heights:** the game's own height function costs 3 to 18 ms a call, too slow for a map. From 1.18 on every climate
  sample already holds the depth below the surface, which gives biome and height at once (0.05 to 0.1 ms). A coarse grid of
  exact values corrects it (off by 0 to 2 then). Before 1.18 heights come from the game's function on a coarser grid, after
  the biomes.
- **Names:** more forms than thought: 26.3 and 26.4 changed the generator again. `getUncachedNoiseBiome` (1.15 to 26.3),
  `getUncachedBiome` (26.4) and `getFirstFreeHeight` (all) cover most of it.
- **The land comes from the running game, not from its saved files:** 26.4 also changed how chunks are saved.
- The server is found through its own thread, which works for every loader without changing the game.

## BloodFlow 1.3: Java for modules

**Permission.** A module lists `java` in its manifest. The Library shows it as "Can run programs (Java) on this computer,
after asking you". Computers only; on phones `BloodFlow.java` says it is not available.

**The question.** The first time a module wants to run Java, BloodFlow itself asks, outside the module's frame:

> **Let BloodCraft run programs?**
> It wants to start Java programs on this computer, such as a Minecraft server with the mods you chose. They can do
> anything you can do, for example read and change your files. Allow this only if you trust the module and the mods.
> [Allow] [Don't allow]

The answer is kept for that module and can be taken back in Settings › Modules. A module installed anew from another
place is asked about again.

**Which Java.** Mojang's own runtimes (8, 16, 17, 21, 25), as the Minecraft launcher uses them: about 100 MB each, every
file checked against its SHA-1, stored once for all modules, listed and removable in Settings. For systems Mojang has
none for (Linux on ARM; Java 8 and 16 on Macs and Windows PCs with ARM), an installed Java of that number is looked for;
without one the module says which to install.

**For modules** (all promises, computers only):

```
BloodFlow.java.status(major)   -> { state: 'ready' | 'missing' | 'impossible', bytes, reason }
BloodFlow.java.install(major)  -> once it is there; progress through java.onProgress
BloodFlow.java.run({ java, args, cwd }) -> { id, write(text), stop(), exit: Promise<{ code, stopped }> }
BloodFlow.java.onOutput(fn)    -> fn({ id, lines })   both outputs, in batches
BloodFlow.files.move(from, to), files.download(name, url, { sha1 })   inside the module's own folder
```

`cwd` lies in the module's own folder. The program gets a clean environment without anything of BloodFlow's.

**The end.** A program belongs to the frame that started it and ends with it. On Windows a job object does that, also when
BloodFlow crashes; on macOS and Linux BloodFlow starts itself as a guard between: when the line to the app breaks, the
guard ends Java and everything Java started. While a program runs, the module bar says so and has a Stop, and closing the
module asks once.

**Also in 1.3:** a file opened while BloodFlow is still starting is no longer lost (found on 2026-12-23).

## BloodCraft 1.1

**Before the first server** the page names what it needs ("Java 21, 110 MB; Minecraft server 1.21.1, 51 MB; Fabric; 48
mods, 44 MB") and asks the user to accept Minecraft's EULA, with a link to it. Nothing is downloaded before. On BloodFlow
before 1.3 the page says what is missing.

**The server** is built per setup in the module's folder: Mojang's server; Fabric and Quilt from their own file lists,
Forge and NeoForge with their installers. It listens only on this computer (127.0.0.1), lets nobody in, and gets memory by
the rules of the Performance page. Mods that are only for players are left out and listed as not tested.

**Test for real** (Check page):

1. Start with all mods. Up → land is made in every dimension for a minute, since many packs crash there.
2. A crash → the report's suspects (`Crash.match`) and the mods that need them are switched off → start again.
3. No suspect → halving: start with one half (and what it needs), then the other, until the smallest group is found.
4. Up at last → for each mod taken out, on request, a start with it alone: "crashes alone" or "crashes together with …".

The page shows every start, what was left out and why; it can be stopped and goes on later. A start that says nothing new
for ten minutes counts as stuck.

**World page:**

- Seed (typed, or random), dimension, coordinates; wheel, pinch, drag, keys.
- Far: biomes in the game's own colours (water, grass and leaves of the biome) with shaded heights. Near: the real top
  blocks in the colours of the game's own maps, which works for every mod's blocks.
- Structures from the game itself, by kind, with a filter. Tapping a place shows biome, height, block and structure, and
  copies a `/tp`.
- The land made is kept per setup and seed; the page shows how much room it takes and can empty it.

**The helper** is a Java agent (`helper/`, our own code, GPL-2.0-only, built for Java 8 with a script in the branch and
delivered as `lib/helper.jar`). It works for every loader because it finds the game's functions by name while the server
runs. Which names those are, BloodCraft works out beforehand and hands over: none needed from 26.1 on and for Forge from
1.20.6 and NeoForge from 1.20.2; else from Mojang's published list, together with Fabric's intermediary names or Forge's.
Only the thirty names it needs are kept. It takes orders as lines and writes tiles as files; it opens no port.

## Order

1. Trial: A against B on real servers, numbers into this document.
2. BloodFlow 1.3: Java for modules, `files.move`, the lost file. Own tests on Windows, macOS and Linux in CI.
3. BloodCraft: building and running the server for every loader; the crash test.
4. The helper and its names; the map.
5. The World page; everything together; real app. Then the question whether to publish.

The app and the module are published only with the user's word, the app first.

## How it is known to work

- **Real servers** on this machine: vanilla, Fabric, Quilt, Forge and NeoForge, versions from 1.14.4 to today, with mods
  that change the world (Terralith, Tectonic, Biomes O' Plenty, …).
- **The map against the truth:** biomes and heights from the helper compared, place by place, with the chunks the server
  saved, read by a reader of its own.
- **The crash test against mods known to crash:** made for it (fails at start, while making land, only together with
  another), and real broken packs.
- **No program left behind:** closed module, closed window, killed app; on Windows, macOS and Linux in CI.
- Not possible here: seeing the pages on a real Windows PC or Mac. The user is told.

## What it needs from the user

Running the server, here for the tests as later on every user's computer, needs **Minecraft's EULA**
(https://aka.ms/MinecraftEULA) to be accepted. GMWester accepted it on 2026-12-23 for the test servers on this machine; in BloodCraft every user is asked
for their own computer.

## Left to the builder

Layout, colours of kinds of structures, sizes of tiles and steps (after the trial), limits for the room the land takes,
how many threads the helper uses.
