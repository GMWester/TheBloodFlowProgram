# Right-click menu entries for modules (BloodZip first): design

Date: 2026-12-19. Status: approved in conversation ("Act right away").

## Intent

The user: "bloodzip should be available through the right click menu on possible systems."
BloodZip is BloodFlow's 7-Zip: people expect to pack and unpack straight from the file manager,
without opening the app first. A module cannot touch the system's menus, so the BloodFlow app adds
the entries for the modules that ask for them, the way it already registers module file types
(`src-tauri/src/filetypes.rs`). BloodZip is the first module to ask; any module can later.

## Goals

- Right-click entries on Windows, Linux (Dolphin, GNOME Files, Caja, Nemo, Thunar) and macOS.
- Entries **act right away** (the user's choice): "Extract here" extracts next to the archive with
  no further questions except before replacing anything.
- BloodZip's entries:
  - on any files or folders: **Add to an archive…** (BloodZip opens with them listed) and
    **Make an archive here** (no questions: the setting last chosen in BloodZip, Balanced at first;
    named after the one item right-clicked, or after the folder holding several; saved beside them,
    "(2)" when the name is taken; not cut into parts);
  - on `.bfza` and `.bfza.001`: **Open**, **Extract here**, **Extract to a folder** (a new folder
    named after the archive, "(2)" when taken). Extracting asks before replacing files that are
    already there (Replace, Keep both, Skip).
  - The window shows the progress and the result.
- A Settings switch, **Right-click menu entries**, on by default (off in portable copies). Turning
  it off, or removing a module, removes its entries.
- `.bfza` becomes a type the app declares for macOS, iOS and Android (like `.bmmf`:
  `tauri.macos.conf.json`, `tauri.ios.conf.json`, `prepare-android.mjs` with its block version
  raised to 1.2.9), so it opens there by double-click and macOS can show the archive entries.

## Non-goals

- Windows 11's short menu (it takes only apps installed as signed packages with a COM extension).
  The entries are under "Show more options" there.
- Android and iOS: no right-click menu. Android's long-press "Open with" already lists BloodFlow,
  which opens `.bfza` in BloodZip. A "Share → BloodZip" target can come later.
- Titles with the file's name in them ("Add to “Photos.bfza”"): static menus cannot do that.
- Entries on a folder's empty space or on drives.

## Anti-goals

- A module writing anywhere other than the folder holding what the user right-clicked, or doing so
  for an entry that did not say it would.
- Entries left behind after their module is removed or the switch is turned off.
- Touching anything of the user's own in those menus (their Thunar actions, their scripts).
- Entries showing on files they do not apply to, where the system can filter.

## Approaches considered

- **What an entry does.** Act right away (picked by the user) vs only open the module with the
  files loaded (keeps today's rules but costs a step every time).
- **Windows.** Classic per-user entries in `HKCU\Software\Classes` (picked: no installer or admin
  rights, follows installed modules). A shell extension DLL (7-Zip's way: one call with every
  selected item, Windows 11's short menu with a signed package) needs COM code and signing that
  cannot be built or tested here. "Send to" shortcuts get every item at once but sit in a submenu.
- **macOS.** Quick Actions written at run time to `~/Library/Services` (picked: one per entry,
  follow installed modules). Services declared in the app bundle are fixed when the app is built;
  a Finder extension needs a separately signed extension target.
- **Linux.** Each file manager's own format (picked); no shared standard covers the common ones.
- **Layout.** Windows lists the entries directly ("BloodZip: Extract here") instead of in a
  "BloodZip ▸" submenu as first described: Windows' own submenus for these entries cannot be
  shared safely between files, folders and archives, and Windows cannot be tested here. Dolphin
  gets a BloodZip submenu, GNOME Files and Caja "Scripts ▸ BloodZip ▸ …", Nemo, Thunar and macOS
  flat "BloodZip: …" entries.

## Design

### Manifest: `menu` (app 1.2.9+, ignored by older apps)

```json
"menu": [
  { "id": "add", "title": "Add to an archive…", "on": ["files", "folders"] },
  { "id": "make-here", "title": "Make an archive here", "on": ["files", "folders"], "folder": true },
  { "id": "open", "title": "Open", "on": ["files"], "extensions": ["bfza", "bfza.001"], "folder": true },
  { "id": "extract-here", "title": "Extract here", "on": ["files"], "extensions": ["bfza", "bfza.001"], "folder": true },
  { "id": "extract-folder", "title": "Extract to a folder", "on": ["files"], "extensions": ["bfza", "bfza.001"], "folder": true }
]
```

- At most 8 entries. `id`: like module ids (2–48 lowercase letters, digits, dashes), unique.
- `title`: 1–60 characters, not starting with a dot, none of `/ \ " % $ ` < > | * ? : &` or
  control characters (they break one of the formats below). Shown as "<Module>: <title>" where
  entries are listed directly.
- `on`: `files`, `folders` or both. `extensions` (files only, so `on` must be just `files`):
  endings without the first dot, one or two parts (`bfza`, `bfza.001`), lowercase letters and
  digits, 1–16 each.
- `folder: true`: the module also gets the folder holding the items, as if the user had picked it
  (to find an archive's other parts and to write next to it).
- A module with `menu` must list the `files` permission.

### Command line and gathering

- Every system runs `<app> --menu <module>:<entry> -- <items…>`. The `--` ends the options.
- Relative items are resolved against the caller's folder (GNOME Files and Caja start scripts in
  the folder shown, with bare names).
- A running BloodFlow receives it through the single-instance plugin; a starting one from its own
  arguments. `--menu` turns off the plain file opening of those arguments.
- Windows starts one program per selected item, so the app gathers requests for the same module
  and entry until 0.6 s pass without a new one (at most 5 s), then delivers them together.

### Delivery

- The entry must still exist (module installed and listing it); otherwise the main window says so
  and the entries are re-synced.
- Items that do not fit the entry (a folder for a files-only entry, a file without one of its
  endings, something that no longer exists) are left out and the window says how many and why.
  This matters where file managers cannot filter (GNOME Files and Caja scripts show everywhere).
- Files become documents, folders folder documents (as `files.pick({ folder: true })` gives).
- With `folder: true` each document carries `parent`: a folder document for the folder holding it
  (one per folder).
- The batch goes to a window the way files opened from outside do (`windows::target_for_files`):
  a window of its own unless one is idle or the user keeps one window. If nothing fits, only the
  notice is shown, in the main window.

### SDK

- `BloodFlow.files.onOpen(fn)` calls `fn(docs, how)`. For a right-click entry `how.menu` is the
  entry's id; otherwise `how` is `{}`. Documents from a `folder: true` entry have `doc.parent`.
- Batches stay separate in the SDK queue (a module starting with two batches gets two calls).

### Registration (per user, at start, after module installs, updates and removals, when the switch changes)

- A record (`menus.json` in the app folder) lists what was written. Everything in the old record
  that is not in the new plan is removed. Only things named `BloodFlow…` / `bloodflow-…` (or listed
  in the record) are ever removed.
- **Windows** (`HKCU\Software\Classes`): one key per entry and place, named
  `BloodFlow.<module>.<entry>`: under `*\shell` (files, no endings), `Directory\shell` (folders),
  `SystemFileAssociations\.<ending>\shell` (each one-part ending), and for two-part endings under
  the last part with `AppliesTo` = `System.FileName:~>".bfza.001"` (several joined with ` OR `).
  Values: `MUIVerb` "<Module>: <title>", `Icon` (the module icon as .ico in the icon cache),
  `MultiSelectModel` "Player"; `command` = `"<exe>" --menu <module>:<entry> -- "%1"`. Then
  `SHChangeNotify`. The keys written are also listed as values of `HKCU\Software\BloodFlow\Menus`
  so the uninstaller (`installer-hooks.nsh`) can remove them before it removes that key.
- **Linux**, for the file managers whose program is on the PATH (`dolphin`, `nautilus`, `caja`,
  `nemo`, `thunar`); the module icon is installed as
  `~/.local/share/icons/hicolor/scalable/apps/bloodflow-<module>.svg`:
  - Dolphin: `~/.local/share/kio/servicemenus/bloodflow-<module>-<n>.desktop`, executable, one file
    per kind of item (`all/all`, `all/allfiles`, `inode/directory`, or the MIME types of one-part
    endings), `X-KDE-Submenu=<Module>`, `X-KDE-Priority=TopLevel`, `Exec=… %F`. Two-part endings
    are left out (Dolphin matches MIME types only).
  - GNOME Files `~/.local/share/nautilus/scripts/<Module>/<title>` and Caja
    `~/.config/caja/scripts/<Module>/<title>`: executable `#!/bin/sh` scripts running
    `exec '<exe>' --menu <module>:<entry> -- "$@"`; a script whose program is gone removes
    itself (packages do not clean users' folders).
  - Nemo: `~/.local/share/nemo/actions/bloodflow-<module>-<entry>.nemo_action` (`Extensions=` `any;`,
    `nodirs;`, `dir;` or the endings; `Quote=double`; `Exec=… %F`).
  - Thunar: actions in `~/.config/Thunar/uca.xml` with `<unique-id>bloodflow-<module>-<entry>`;
    when the user has no such file it starts as a copy of the system's (so "Open Terminal Here"
    stays). Patterns `*` or `*.bfza;*.bfza.001`.
- **macOS**: `~/Library/Services/BloodFlow <module> <entry>.workflow` Quick Actions (Info.plist with
  the title, Finder only, `public.item` / `public.data` / `public.folder` or the app's declared type
  for the ending; document.wflow running `open -n -b com.gmwester.bloodflow --args --menu … -- "$@"`),
  then `pbs -update`. Endings the app bundle does not declare (and two-part ones) are left out.
  When BloodFlow is no longer there, the Quick Action removes itself instead of failing.

### Settings

- Settings, Files: **Right-click menu entries** ("BloodFlow adds its modules' entries, such as
  BloodZip's Extract here, to the file manager's right-click menu"), `files.menu`, default on
  except portable copies; changing it re-syncs. Shown on computers only.

### What is left to the builder

- Module code layout inside the app (`menus.rs` for planning and writing, delivery in `docs.rs`).
- Wording of notices; how the BloodZip window presents a right-click job.

## Testing

- Rust unit tests: manifest checks, argument parsing, matching items to entries, gathering, the
  Windows key plan (a pure function, tested on Linux), the Linux files (written into a temporary
  home with stub file-manager programs on the PATH, then removed), the Thunar merge, the macOS
  workflow text (also parsed as a property list).
- Browser checks: the app page receives a batch and the module gets `fn(docs, { menu })` with
  `parent`; BloodZip's entries make and extract in a stand-in folder.
- Not testable here: Explorer, Finder and the Linux file managers themselves. The release notes
  say what to try.
