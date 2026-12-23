# BloodCraft: Minecraft setups, their worlds, their speed and their conflicts

Approved by GMWester on 2026-12-23 ("Publish and build") as shown in the conversation. Points marked
*(my call)* were not discussed; they can be changed without touching the rest.

## Intent

Someone who plays modded Minecraft tries out a setup before playing it: a version, a mod loader and a
list of mods. BloodCraft holds that one list and answers three questions about it:

1. **World:** what does a seed look like with exactly this setup?
2. **Performance:** which mods make it faster, and with which JVM flags should it start?
3. **Check:** which mods of a pack do not fit together, and which ones crash it?

In the user's words: "choose a minecraft version and then a modloader for that version and then be able to
put in any mod for that combination by downloading from curseforge and modrinth from inside the module", "a
seedmap of how the world generates with that combination", "choose between 2d and 3d … to see exactly how it
looks at large scale", "accept loose jar files too", "select version and modloader and get back all
performance mods for that version and jvm flags", "every single minecraft version is possible to select and
all modloaders", "accept a modpack zip and look through it and see exactly which mods are incompatible and
cause crashes".

## Goals

- Every version Mojang lists can be picked (936 on 2026-12-23: 105 releases, 770 snapshots, 26 betas, 35
  alphas), and every mod loader that exists for it.
- One mod list, filled from Modrinth, CurseForge, loose `.jar` files and modpack zips.
- On computers the answers come from the real game: the server of that version, with that loader and those
  mods, makes the world and shows which mods crash.
- Every device gets the list, the performance page and the checks that need only the files.

## Non-goals

- Not a launcher: BloodCraft does not start the game to play, signs nobody in, manages no accounts.
- No shaders or resource packs, no server hosting.
- Mods and Minecraft files are never part of the module; every device downloads them from their own source.

## Anti-goals

- A map that is wrong without saying so. Where a mod's effect cannot be shown, the module says which mod and
  why.
- A "compatible" that was only guessed. Results say how they are known: declared by the mod, found in its
  files, or seen in a real start.
- Downloading or running anything the user has not asked for.

## Constraints

- Module rules of AI_GUIDE.md: GPL-2.0-only, all platforms, works with a mouse, touch and keyboard from 360 px
  up, theme variables, no code from other servers, SDK storage.
- Module frames cannot start programs: steps 2 and 3 need a new app version. Phones never run the server.
- CurseForge answers only with a key it issued. As Prism Launcher does (looked up in its source on
  2026-12-23, at the user's request), BloodCraft gets a key of its own: GMWester asks CurseForge for it once,
  and it comes with the module, so nobody else needs one. Prism's own key may not be used by others. Until it
  is there, and for anyone who prefers it, a key can be entered in the module's settings.
- Authors can forbid downloads outside CurseForge's site: CurseForge then gives no address. As Prism does,
  the module first looks for the same file (by its SHA-1) on Modrinth, and for the rest opens the mod's page
  and waits for the file: in the Downloads folder, where the app can read it, or handed over by the user.
- Mojang has no server for versions before 1.2.5 (67 releases, betas and alphas): no exact map there.
- Minecraft's EULA has to be accepted by the user before a server runs.
- "Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft." stands in the
  module and its README.

## Approaches

1. **Work it out in the module.** The rules of plain Minecraft and of mods that describe their world in data
   files can be calculated (deepslate, MIT, does it). Works on every device, at once. But mods that make their
   world with code (Biomes O' Plenty, Biomes You'll Go, …) are not shown, and results drift when the game
   changes.
2. **Run the real game.** The version's server with the loader and mods makes the world. Right for every mod,
   and the only way to see real crashes. Needs a computer, a download per version, and time.
3. **Both** *(picked)*: the real game on computers, the calculated map on phones, for what it can show.

## The module

Id `bloodcraft`, branch `bloodcraft`. Top: **version**, **loader**, loader build. Below, pages:
**Mods** (the list and the search), **Performance**, **Check**, and from step 2 **World**.

### Setup

- Versions from Mojang's `version_manifest_v2.json`, newest first, with a search field and the groups
  Releases, Snapshots, Betas, Alphas. The last list is kept for use without a network.
- Loaders from their own lists: Fabric, Quilt, Forge, NeoForge (their Maven repositories), LiteLoader, and the
  loaders for old versions that Modrinth knows (Legacy Fabric, Babric, Ornithe, Rift, Risugami's ModLoader,
  NilLoader) *(my call: for these the loader itself is chosen, not its build)*. Only loaders that exist for
  the version are offered, plus "No loader".
- Changing version or loader keeps the list: every mod from a site looks for its file for the new setup; one
  that has none stays in the list, marked.

### Mods

- One search over Modrinth and CurseForge, limited to the setup, sorted by downloads; filter: all, changes
  the world, performance. The same mod on both sites is one row.
- Adding takes the newest release for the setup (a beta or alpha only when there is no release) and its
  required mods. Files are checked against the site's hash.
- Loose jars: picked, dropped on the module, or opened with it. Their own description says what they are; a
  hash lookup finds the page of known ones.
- Modpacks: Modrinth `.mrpack`, CurseForge zip, Prism/MultiMC instance, any zip with jars in it. Opening one
  sets version, loader and list.
- The list can be saved: jars into a folder or as a zip, or as a `.mrpack`.

### Performance

- Every mod in the sites' performance category for the setup, sorted by downloads.
- On top a set that goes together: one mod per job (drawing, game logic, memory, light, …), from a list in
  the module of known performance mods and what each does; only those that have a file for the setup, and only
  when the check below finds nothing against the set.
- Mods that do the same job or exclude each other are marked.
- JVM flags for the Java version the game needs, the computer's memory and cores, playing or server, with one
  line for each flag on why it is there. Every combination the module can give is accepted by that Java.

### Check

From the files, on every device. Each finding names the mods, says how it is known, and what to do:

- wrong loader; wrong Minecraft version; loader or Java too old
- a required mod missing or in the wrong version; the same mod twice
- conflicts the mods declare; conflicts the module knows (OptiFine with Sodium, …)
- files that are broken or no mods
- crash reports and logs (in the pack, or dropped): the mods they point to

From step 2 on computers: **Test it for real.** The server starts with the pack; when it crashes, the report's
suspects are taken out and it starts again until it runs. The result is the list of mods that crash it, alone
or together, with the line of the report that shows it. Client-only mods are left out of the test and listed
as not tested.

### World (steps 2 to 4)

- Seed (typed or random), dimension, 2D or 3D.
- 2D: biomes with shaded heights, structures, coordinates; tap for the details of a place. A rough map first,
  then sharper where one looks.
- 3D: the same place, flown over: real blocks with the game's and the mods' textures nearby, simpler terrain
  to the horizon.
- On phones the calculated map, with a note naming the mods it cannot show.

## Order

Each step is usable on its own and published only with the user's word.

1. **BloodCraft 1.0:** setup, mods, performance, check from the files. No app update needed.
2. **BloodFlow 1.3 and BloodCraft 1.1:** the app can run Java for a module that lists the new permission, asks
   the user the first time, and stops it with the module. Test for real; the 2D map.
3. **BloodCraft 1.2:** the 3D view.
4. **BloodCraft 1.3:** the calculated map for phones, and for a first look on computers.

Steps 2 to 4 get their own technical design when they are reached; what is above holds for them.

## How it is known to work

- Every part that decides something (version ranges, conflicts, flags, modpack formats, crash reports) has
  tests with real files from the sites and with made-up ones for the odd cases.
- Flags are tried with Java 8, 17, 21 and 25.
- The page is driven in Chromium at 360 px and 1280 px, against the real services where they can be reached.
- CurseForge can only be tried for real with a key; until then its part is tested against its documented
  answers, and the module's notes say so.

## Left to the builder

File layout, wording, layout of the pages in BloodFlow's style, the list of known performance mods and
conflicts, how much is loaded at a time.
