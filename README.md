# BloodCraft

A module for [BloodFlow](https://github.com/GMWester/TheBloodFlowProgram) that puts a Minecraft setup together and tells you about it, before you play: which mods there are for it, which make it faster, and which do not fit together.

## The setup
The line on top is the setup: **Minecraft 1.21.1 with Fabric 0.20.1**. Press the version, the loader or its build to choose another one.
- Every version Mojang lists: releases, snapshots, betas and alphas.
- Every loader there is for it: Fabric, NeoForge, Forge, Quilt and LiteLoader, and for old versions Legacy Fabric, Babric, Ornithe, Rift, Risugami's ModLoader and NilLoader. Only those that exist for the version are offered.
- Changing the setup keeps your mods: each one looks for its file for the new setup, and one that has none stays in the list, marked.

## Mods
Search Modrinth and CurseForge together, or bring your own:
- **jar files**, picked or dropped; ones a site knows are recognised;
- **a mods folder** (on computers);
- **a modpack**: Modrinth's `.mrpack`, CurseForge's zip, an exported instance of Prism Launcher or MultiMC, or any zip with mods in it. It sets the version, the loader and the list, with exactly the files it names.

What a mod requires comes along and goes again when nothing needs it. **Save** puts the mods into the folder of your launcher, into a zip, or into a `.mrpack` that the Modrinth App, Prism Launcher and others open. Only mods are saved: the settings, resource packs and shaders of a pack you opened are not in it.

### CurseForge
CurseForge answers apps only with a key. Until BloodCraft has one of its own, you can enter yours in the module's settings (console.curseforge.com, API keys); without a key only Modrinth is searched. The key is sent to CurseForge and to nobody else.

Some authors do not let apps download their files. If Modrinth has the very same file, BloodCraft takes it from there. For the others it opens the page of the mod: press download there, and BloodCraft takes the file from your Downloads folder.

## Performance
**Mods that go together**: one mod for each job (drawing, the game's own work, memory, light …), the best one that exists for your setup, checked against each other and against your list. Add them all with one press. Below are all other performance mods of the sites, most used first.

**JVM flags** for the Java your version runs with, the memory and the cores of the computer, for playing or for a server, each with the reason why it is there. Every line the module can give was tried with Java 8, 17, 21 and 25.

## Check
BloodCraft looks into every mod and says what will stop the game and what is worth a look: mods for another loader or version, a loader or Java that is too old, mods that are missing or there in the wrong version, conflicts the mods name themselves and some that only experience tells, the same mod twice, damaged files. Each finding says how it is known and offers a way out.

**Has it crashed?** Give it the crash report or the log, and it names the mods that are to blame.

What it cannot see are mods that only fail while the game runs. A test with the real game is the next step.

## What goes where
BloodCraft asks Mojang for the versions, the loaders' own servers for their builds, and Modrinth and CurseForge for mods. To check a mod it reads only the few kilobytes that describe it; whole files are downloaded when you save them. Nothing else leaves your device, and there is no Minecraft or mod file in the module itself.

---

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.

Licensed under the GNU GPL v2.0 (see `LICENSE`). Third-party code is listed in `THIRD_PARTY.md`. Tests: `node --test "tests/*.test.mjs"` (Node 22); `node tests/flags-real.mjs` starts real Javas. Developer notes are in the Module catalog of `AI_GUIDE.md` on the `main` branch.
