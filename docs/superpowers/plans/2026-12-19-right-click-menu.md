# Right-click Menu Entries Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Modules list right-click entries in their manifest; BloodFlow 1.2.9 adds them to Windows', Linux file managers' and macOS Finder's menus and hands the clicked items (and, when asked, their folder) to the module; BloodZip uses it for Add, Make here, Open, Extract here and Extract to a folder.

**Architecture:** `src-tauri/src/menus.rs` holds the pure parts (argument parsing, matching items to entries, gathering Windows' one-process-per-item calls, the text and keys each system needs) and the per-system writers, driven like `filetypes.rs` by a record file. Delivery reuses the opened-files path (`docs.rs` queue per window, an event, a take command), carrying `{ module, menu }` and `parent` folder documents to `files.onOpen(fn(docs, how))`.

**Tech Stack:** Rust (Tauri 2.13, winreg on Windows), plain JS (app page, SDK), Node test runner, Playwright (browser checks), the debug app under Xvfb (Linux end-to-end).

**Spec:** `docs/superpowers/specs/2026-12-19-right-click-menu-design.md`

## Global Constraints

- App version 1.2.9 (`tauri.conf.json`, `Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json`, `.github/release-notes.md`). Older apps ignore `menu`.
- Manifest `menu`: at most 8 entries; `id` passes `modules::valid_id`, unique; `title` 1–60 characters after trimming, not starting with `.`, none of `/ \ " % $ ` < > | * ? : &` or control characters; `on` ⊆ {`files`, `folders`}, not empty; `extensions` only with `on` = [`files`], each `^[a-z0-9]{1,16}(\.[a-z0-9]{1,16})?$`; `folder` boolean; a module with `menu` lists the `files` permission.
- Command line: `<app> --menu <module>:<entry> -- <items…>`; relative items are resolved against the caller's folder; `--menu` turns off plain file opening of the same arguments.
- Gathering: same module and entry, delivered 600 ms after the last request, at most 5 s after the first.
- Names: Windows keys `BloodFlow.<module>.<entry>`; Linux files `bloodflow-<module>-…`, icons `bloodflow-<module>`; Thunar `<unique-id>bloodflow-<module>-<entry></unique-id>`; macOS `~/Library/Services/BloodFlow <module> <entry>.workflow`; record `menus.json` in the app folder; Windows list `HKCU\Software\BloodFlow\Menus`.
- Shown titles: "<Module name>: <title>" where entries are listed directly (Windows, Nemo, Thunar, macOS); plain titles in Dolphin's `X-KDE-Submenu=<Module name>` and in GNOME Files' and Caja's `scripts/<Module name>/`.
- Setting `files.menu`, default on except portable copies; computers only.
- `.bfza` declared like `.bmmf`: macOS/iOS `exportedType` `com.gmwester.bloodflow.bfza` conforming to `public.archive`, `public.data`, MIME `application/x-bfza`, role Editor, rank Owner; Android `ours` gets `bfza`, `OPEN_FILES` becomes `bloodflow-open-files 1.2.9`.
- Repository rules (AI_GUIDE): modules GPL-2.0-only, all platforms, `node scripts/validate-module.mjs <folder>` prints OK; update the Module catalog and the SDK/manifest reference on `main`.
- Commits end with the session's two trailer lines. Nothing goes to `main`, to a module branch or to a release without the user's yes.
- Tests: `cargo test --manifest-path src-tauri/Cargo.toml`, `node --test tests/unit/*.test.mjs`, the browser and end-to-end checks in the scratchpad.

## Review Focus

1. Paths with spaces, `'`, `$` and letters like `ü`: every system's command hands them over unchanged (Task 4–6 quoting tests; Task 7's end-to-end item "Hänsel's $file.txt"). A `"` in a Linux or macOS name survives everywhere except Nemo, whose double quoting cannot carry it (accepted).
2. Windows with 40 selected files, the app not running: one BloodZip window with all 40 (Task 2: 40 requests 10 ms apart → one batch; a request 700 ms later → a second batch).
3. An entry clicked after its module was removed (or the switch turned off): the main window says the module is not installed and the entries are synced again; no window opens for it (Task 3 test "unknown module").
4. A Thunar `uca.xml` with the user's own actions, comments and Windows line ends: only ours change, theirs stay byte for byte (Task 5 merge tests).
5. Items an entry does not fit (GNOME Files scripts show everywhere; a folder for a files-only entry; `ARCHIVE.BFZA.001` in capitals; a file deleted meanwhile): left out and counted, matched without regard to case; none left → only the notice (Task 2 table, Task 3 test).

---

### Task 1: The `menu` field in module manifests

**Files:**
- Modify: `src-tauri/src/modules.rs` (struct, validation, tests), `scripts/validate-module.mjs`
- Test: `src-tauri/src/modules.rs` `mod tests`; `tests/unit/validate-menu.test.mjs` (runs the script on temporary module folders)

**Interfaces:**
- Produces: `pub struct MenuSpec { pub id: String, pub title: String, pub on: Vec<String>, #[serde(default)] pub extensions: Vec<String>, #[serde(default)] pub folder: bool }` (camelCase serde); `Manifest.menu: Vec<MenuSpec>` with `#[serde(default, skip_serializing_if = "Vec::is_empty")]`; `pub fn valid_menu_title(t: &str) -> bool`; `pub fn valid_ending(e: &str) -> bool`. `validate_manifest` rejects bad entries with a message naming the entry id.

- [ ] **Step 1: Write the failing tests**: `menu_entries_are_checked` — accepts the spec's BloodZip list (with `permissions: ["files"]`); rejects: 9 entries; a repeated id; `"title": ".hidden"`; `"title": "Add & go"`; a 61-character title; `"on": []`; `"on": ["drives"]`; `extensions` with `on: ["files","folders"]`; ending `"BFZA"`; ending `"a.b.c"`; a `menu` without the `files` permission. `valid_ending("bfza.001") == true`. The script test: the same good and bad manifests → exit code 0 / 1 with the entry id in the message.
- [ ] **Step 2: Run** `cargo test --manifest-path src-tauri/Cargo.toml menu_entries` and `node --test tests/unit/validate-menu.test.mjs` → FAIL (no field).
- [ ] **Step 3: Implement** the struct, the checks in `validate_manifest` (after `opens`), and the same rules in `validate-module.mjs` (`menu must be an array of at most 8 entries` …).
- [ ] **Step 4: Run** both → PASS; the whole cargo suite and `node --test tests/unit/*.test.mjs` still pass.
- [ ] **Step 5: Commit** "Modules can list right-click menu entries (manifest menu)".

### Task 2: Arguments, matching and gathering (`menus.rs`, pure)

**Files:**
- Create: `src-tauri/src/menus.rs` (and `mod menus;` in `lib.rs`)
- Modify: `src-tauri/src/docs.rs` (`paths_from_args` returns nothing when `--menu` is present)
- Test: `menus.rs` `mod tests`, `docs.rs` tests

**Interfaces:**
- Consumes: `modules::MenuSpec`, `modules::valid_id`.
- Produces:
  - `pub struct MenuRequest { pub module: String, pub entry: String, pub items: Vec<PathBuf> }` (Clone, Debug, PartialEq)
  - `pub fn parse_args(args: &[String], cwd: &Path) -> Option<MenuRequest>` (skips `args[0]`; items after `--`, else after the `module:entry` argument; relative → `cwd.join`)
  - `pub fn fits(spec: &MenuSpec, path: &Path, is_dir: bool) -> bool` (endings compared lowercase, `name.ends_with("." + ending)` and longer than it)
  - `pub struct Gatherer` with `pub fn add(&self, req: MenuRequest, now: Instant)` and `pub fn due(&self, now: Instant) -> Vec<MenuRequest>`; `pub const QUIET: Duration = 600 ms`, `pub const LONGEST: Duration = 5 s`. Same (module, entry) merges items in arrival order without repeats.

- [ ] **Step 1: Write the failing tests**:
  - `parses_menu_args`: `["app","--menu","bloodzip:add","--","a b.txt","/x/y"]` with cwd `/home/u` → items `["/home/u/a b.txt","/x/y"]`; without `--` the same; `--menu ../x:add` → None; `--menu bloodzip` (no entry) → None; `--menu bloodzip:add` with no items → None.
  - `paths_from_args_ignores_menu_calls`: a real temp file after `--menu bloodzip:add --` → `paths_from_args` returns `[]`.
  - `fits_items` (table): add (files+folders) fits a file and a dir; extract (files, `bfza`,`bfza.001`) fits `x.bfza`, `ARCHIVE.BFZA.001`, not `x.bfza.002`, not `bfza` (bare name), not `x.zip`, not a dir named `y.bfza`; folders-only entry does not fit a file.
  - `gathers_one_click`: 40 requests 10 ms apart → `due` empty until 600 ms after the last, then one request with 40 items; a 41st 700 ms later → a second batch; a stream that never pauses → delivered at 5 s; two entries → two batches.
- [ ] **Step 2: Run** `cargo test --manifest-path src-tauri/Cargo.toml menus` → FAIL.
- [ ] **Step 3: Implement** them.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Right-click calls: arguments, matching items, gathering one click".

### Task 3: Delivering a right-click call to its module

**Files:**
- Modify: `src-tauri/src/docs.rs` (batches, parents, window routing, `menu_take`), `src-tauri/src/menus.rs` (`request`), `src-tauri/src/lib.rs` (start-up arguments, single-instance callback, command list), `src/js/docs.js`, `src/js/bridge.js`, `src/js/views/runner.js`, `src/js/api.js` (stand-in `menu_take` → `[]`), `src/sdk/bloodflow.js`
- Test: `docs.rs` tests; browser check `scratchpad/menu-ui/check.mjs` (the app page in Chromium with its stand-in backend, as `drop-ui/check.mjs` does)

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - `pub struct MenuDoc { #[serde(flatten)] pub doc: DocInfo, pub parent: Option<DocInfo> }`; `pub struct MenuBatch { pub module: String, pub menu: String, pub title: String, pub docs: Vec<MenuDoc>, pub left_out: usize, pub notice: Option<String> }` (camelCase).
  - `pub fn menu_batch(store: &DocStore, spec: Option<(&str /*module name*/, &MenuSpec)>, req: &MenuRequest) -> MenuBatch` (pure enough to test: inserts docs, one parent folder doc per folder when `spec.folder`; `None` spec → no docs, notice "<module> is not installed any more…").
  - `pub fn open_for_menu<R: Runtime>(app: &AppHandle<R>, req: MenuRequest)`: finds the spec in the installed manifests, builds the batch, queues it for the window `windows::target_for_files` picks (the main window when nothing fits), emits `menu-opened` to it, shows it; a missing module also triggers `menus::refresh` (Task 7; a no-op until then).
  - `DocStore::queue_menu(&self, window: &str, b: MenuBatch)`, `DocStore::take_menu(&self, window: &str) -> Vec<MenuBatch>`; `#[tauri::command] pub fn menu_take<R: Runtime>(window: WebviewWindow<R>, store: State<'_, DocStore>) -> Vec<MenuBatch>`.
  - `menus::request<R: Runtime>(app: &AppHandle<R>, req: MenuRequest)` (gatherer in managed state, one timer thread while anything is pending).
  - JS: `openDocs(docs, { module, role, how })`; `deliver(moduleId, docs, how = {})`; queues hold `{ docs, how }`; `takeQueued(id)` → `[{ docs, how }]`; `onDeliver(fn(moduleId, docs, how))`; `deliverDocs(moduleId, docs, how)` posts `{ event: 'files.open', data: docs, how }`; bridge `init` returns `opened: [{ docs, how }]`; `initDocs` listens to `menu-opened` → takes batches → toast for `notice` → `openDocs(b.docs, { module: b.module, how: { menu: b.menu } })`; outside Tauri `window.__bfMenu(batch)` does the same.
  - SDK: `files.onOpen(fn)` → `fn(docs, how)` (`how` `{}` for plain opening); the queue keeps batches apart.

- [ ] **Step 1: Write the failing Rust tests**: `menu_batch_folders` (a dir for `add` → a folder doc, `folder: true`, its name; a file → a file doc); `menu_batch_gives_parents` (two files in one temp folder + one in another, spec `folder: true` → 3 docs, 2 distinct parent tokens, parents are folder docs, writable); `menu_batch_leaves_out` (a dir and a missing file for a files-only entry → 1 doc, `left_out` 2, notice names the entry); `menu_batch_unknown_module` (spec None → 0 docs, notice says not installed); `take_menu_once` (queued for "window-2", taken once, empty after, other windows get nothing).
- [ ] **Step 2: Write the failing browser check** (`menu-ui/check.mjs`, stand-in with an installed test module whose page records `onOpen` calls): `__bfMenu({ module:'bloodzip', menu:'extract-here', title:'x.bfza', docs:[{…, parent:{…, folder:true}}], leftOut:1, notice:'…' })` → the module view opens, its handler got `how.menu === 'extract-here'` and `docs[0].parent.folder === true`; the notice shows; a plain `openDocs` delivery gives `how` `{}`; two batches before the module starts → two calls, not one merged.
- [ ] **Step 3: Run** both → FAIL.
- [ ] **Step 4: Implement**; in `lib.rs` parse `--menu` before `paths_from_args`/`module_from_args` (start: queue after setup; single-instance: check it first, with the callback's `cwd`); register `menu_take`.
- [ ] **Step 5: Run** → PASS; cargo suite, unit tests and `drop-ui/check.mjs` still pass.
- [ ] **Step 6: Commit** "Right-click calls reach their module with the folder they came from".

### Task 4: Windows entries

**Files:**
- Modify: `src-tauri/src/menus.rs` (plan + `#[cfg(windows)]` writer), `src-tauri/src/filetypes.rs` (move the SVG→ICO code into `pub fn svg_to_ico(svg: &[u8], path: &Path) -> bool` for both), `src-tauri/windows/installer-hooks.nsh`
- Test: `menus.rs` tests (run on Linux)

**Interfaces:**
- Consumes: `ModuleMenu` (Task 7 defines `collect`; this task defines the type): `pub struct ModuleMenu { pub module: String, pub name: String, pub icon_svg: Option<Vec<u8>>, pub entries: Vec<MenuSpec> }`.
- Produces: `pub struct RegKey { pub path: String, pub values: Vec<(String, String)> }` (path under `Software\Classes`, `""` = default value); `pub fn windows_plan(menus: &[ModuleMenu], exe: &str, icon: &dyn Fn(&str) -> String) -> Vec<RegKey>`; `#[cfg(windows)] pub fn apply_windows(old: &[String], plan: &[RegKey]) -> Result<Vec<String>, String>` (returns the entry key paths written; deletes old ones not in the plan, only if their last part starts with `BloodFlow.`; rewrites `HKCU\Software\BloodFlow\Menus` values "0".."n"; `SHChangeNotify`).

- [ ] **Step 1: Write the failing test** `windows_keys`: for the spec's BloodZip list and exe `C:\Program Files\BloodFlow\bloodflow.exe` the plan has `*\shell\BloodFlow.bloodzip.add` and `Directory\shell\BloodFlow.bloodzip.add` (MUIVerb "BloodZip: Add to an archive…", `MultiSelectModel` "Player", `Icon` from the closure) with `…\command` default `"C:\Program Files\BloodFlow\bloodflow.exe" --menu bloodzip:add -- "%1"`; `SystemFileAssociations\.bfza\shell\BloodFlow.bloodzip.extract-here` without `AppliesTo`; `SystemFileAssociations\.001\shell\BloodFlow.bloodzip.extract-here` with `AppliesTo` `System.FileName:~>".bfza.001"`; two two-part endings with the same last part join as `… OR …`; no key for a module without entries.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (and the uninstaller loop before `DeleteRegKey HKCU "Software\BloodFlow"`: `${Do}` `EnumRegValue $R7 HKCU "Software\BloodFlow\Menus" $R8` … `DeleteRegKey HKCU "Software\Classes\$R6"` … `${Loop}`). `cargo check --target x86_64-pc-windows-gnu` if that target is installed, else note that the Windows writer is compiled by the release build only.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** "Right-click entries on Windows".

### Task 5: Linux entries

**Files:**
- Modify: `src-tauri/src/menus.rs` (`#[cfg(any(target_os = "linux", test))]` text builders + writer)
- Test: `menus.rs` tests (temporary home, stub programs on a temporary PATH)

**Interfaces:**
- Produces: `pub struct FileManagers { pub dolphin: bool, pub nautilus: bool, pub caja: bool, pub nemo: bool, pub thunar: bool }` with `pub fn found(path_var: &OsStr) -> FileManagers`; `pub fn linux_files(menus: &[ModuleMenu], exe: &str, fm: &FileManagers, mime_of: &dyn Fn(&str) -> Option<String>) -> Vec<(PathBuf /*relative to home*/, String, bool /*executable*/)>`; `pub fn thunar_merge(existing: &str, ours: &[(String /*unique id*/, String /*action xml*/)]) -> String` (removes every action whose unique-id starts with `bloodflow-`, adds ours before `</actions>`, keeps everything else as it was); `pub fn apply_linux(home: &Path, config: &Path, old: &[PathBuf], files: &[(PathBuf, String, bool)], thunar: Option<String>) -> Result<Vec<PathBuf>, String>`.
- Exact formats: Dolphin `[Desktop Entry]` `Type=Service`, `ServiceTypes=KonqPopupMenu/Plugin`, `MimeType=…;`, `Actions=…;`, `X-KDE-Submenu=<Module>`, `X-KDE-Priority=TopLevel`, `Icon=bloodflow-<module>`, per action `Name=`, `Icon=`, `Exec="<exe>" --menu m:e -- %F` (Desktop Entry quoting: `"`, `` ` ``, `$`, `\` escaped inside quotes); kinds: `all/all` (files+folders), `all/allfiles`, `inode/directory`, MIME types of one-part endings (two-part endings left out). Scripts: `#!/bin/sh`, a comment naming BloodFlow and the module, `[ -x '<exe>' ] || { rm -f "$0"; exit 0; }`, `exec '<exe>' --menu m:e -- "$@"` (single quotes, `'` → `'\''`). Nemo `[Nemo Action]` `Name=<Module>: <title>`, `Comment=The BloodFlow Program`, `Exec="<exe>" --menu m:e -- %F`, `Icon-Name=bloodflow-<module>`, `Selection=notnone`, `Extensions=any;|nodirs;|dir;|bfza;bfza.001;`, `Quote=double`. Thunar `<action><icon>bloodflow-<module></icon><name><Module>: <title></name><unique-id>bloodflow-<module>-<entry></unique-id><command>"<exe>" --menu m:e -- %F</command><description>The BloodFlow Program</description><patterns>*</patterns>…flags</action>` (`<directories/>`; files: `<audio-files/><image-files/><other-files/><text-files/><video-files/>`; endings: `*.bfza;*.bfza.001`), XML-escaped; when `~/.config/Thunar/uca.xml` is missing, start from `$XDG_CONFIG_DIRS`/`/etc/xdg` `Thunar/uca.xml`, else `<?xml version="1.0" encoding="UTF-8"?>\n<actions>\n</actions>\n`. Module icon: `.local/share/icons/hicolor/scalable/apps/bloodflow-<module>.svg`, then `gtk-update-icon-cache` as filetypes.rs runs it.

- [ ] **Step 1: Write the failing tests**: `linux_files_for_bloodzip` (all five found: Dolphin gets two files, `all/all` with add+make-here and `application/x-bfza` with the three archive entries, both `X-KDE-Submenu=BloodZip`; scripts `nautilus/scripts/BloodZip/Extract here` and `caja/scripts/BloodZip/Extract here` are executable; `Exec` for exe `/opt/Blood Flow/bloodflow` is `"/opt/Blood Flow/bloodflow" --menu bloodzip:extract-here -- %F`; a script for exe `/home/o'neil/bloodflow.AppImage` contains `'/home/o'\''neil/bloodflow.AppImage'`); `only_found_file_managers` (only `nemo` on PATH → only Nemo files); `thunar_keeps_theirs` (a uca.xml with the user's action, a comment and CRLF line ends → theirs unchanged byte for byte, ours added; merging twice gives the same text; removing ours restores the original); `apply_and_remove` (temporary home: files written with the right modes, then an empty plan removes every file and the empty `BloodZip` script folders, and nothing else).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; check the Dolphin and Nemo text with `desktop-file-validate` where installed (Nemo's keys are its own, so only Dolphin's).
- [ ] **Step 5: Commit** "Right-click entries on Linux (Dolphin, GNOME Files, Caja, Nemo, Thunar)".

### Task 6: macOS entries and `.bfza` in the app bundles

**Files:**
- Modify: `src-tauri/src/menus.rs` (`mac_workflow` builder + `#[cfg(target_os = "macos")]` writer), `src-tauri/tauri.macos.conf.json`, `src-tauri/tauri.ios.conf.json`, `scripts/prepare-android.mjs`
- Test: `menus.rs` tests; `python3 -I -c "import plistlib,sys; plistlib.loads(open(sys.argv[1],'rb').read())"` on the generated texts

**Interfaces:**
- Produces: `pub const MAC_TYPES: &[(&str, &str)]` (ending → UTI: `bgsi`, `bgmm`, `bmproj`, `bmmf`, `bfza` → `com.gmwester.bloodflow.<ending>`); `pub fn mac_send_types(spec: &MenuSpec) -> Option<Vec<String>>` (`public.item` for files+folders, `public.data` files, `public.folder` folders, UTIs of endings; None when an ending has no UTI or has two parts); `pub fn mac_workflow(module_id: &str, module_name: &str, spec: &MenuSpec, types: &[String]) -> (String /*Contents/Info.plist*/, String /*Contents/document.wflow*/)`; `#[cfg(target_os = "macos")] pub fn apply_mac(old: &[PathBuf], plan: Vec<(PathBuf, String, String)>) -> Result<Vec<PathBuf>, String>` (then `/System/Library/CoreServices/pbs -update`).
- Exact content: Info.plist `NSServices` → one dict: `NSMenuItem` {`default` = "<Module>: <title>"}, `NSMessage` `runWorkflowAsService`, `NSRequiredContext` {`NSApplicationIdentifier` `com.apple.finder`}, `NSSendFileTypes` = types. document.wflow: one "Run Shell Script" action (`ActionBundlePath` `/System/Library/Automator/Run Shell Script.action`, `BundleIdentifier` `com.apple.RunShellScript`, `Class Name` `RunShellScriptAction`, `ActionParameters` {`COMMAND_STRING`, `CheckedForUserDefaultShell` true, `inputMethod` 1, `shell` `/bin/sh`, `source` ""}), `workflowMetaData` {`serviceInputTypeIdentifier`/`inputTypeIdentifier` `com.apple.Automator.fileSystemObject`, `serviceOutputTypeIdentifier`/`outputTypeIdentifier` `com.apple.Automator.nothing`, `serviceApplicationBundleID` `com.apple.finder`, `workflowTypeIdentifier` `com.apple.Automator.servicesMenu`, `presentationMode` 15}. COMMAND_STRING: `open -n -b com.gmwester.bloodflow --args --menu m:e -- "$@" || rm -rf "$HOME/Library/Services/BloodFlow m e.workflow"`.

- [ ] **Step 1: Write the failing tests**: `mac_types` (add → `public.item`; folders-only → `public.folder`; extract → `["com.gmwester.bloodflow.bfza"]` (the two-part ending is dropped, the one-part kept); an entry with only `bfza.001` → None); `mac_workflow_text` (both texts contain the title XML-escaped (`<`/`&` cannot occur, `'` and `…` stay), the command, `com.apple.finder`; the generated files parse with `plistlib`).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**, and add `.bfza` to the two bundle configs (next to `bmmf`) and `prepare-android.mjs` (`ours`, `OPEN_FILES`).
- [ ] **Step 4: Run** → PASS; `node scripts/prepare-android.mjs --check` if the script has a dry mode, else read the diff.
- [ ] **Step 5: Commit** "Right-click entries on macOS (Quick Actions); .bfza declared for macOS, iOS and Android".

### Task 7: Keeping the entries in step, the setting, and the real app on Linux

**Files:**
- Modify: `src-tauri/src/menus.rs` (`collect`, record, `sync`, `refresh`, commands), `src-tauri/src/lib.rs` (sync at start, commands), `src-tauri/src/modules.rs` (call `menus::refresh` where `filetypes::refresh` is called), `src/js/views/settings.js`
- Test: `menus.rs` tests; end-to-end `scratchpad/menu-e2e/run.sh` with the debug app

**Interfaces:**
- Produces: `pub fn collect(state: &AppState) -> Vec<ModuleMenu>` (installed modules with entries, sorted by id; icons read like file-type icons); `pub fn wanted(state: &AppState) -> bool` (`/files/menu`, default `!portable`); `pub fn supported() -> bool` (Windows, Linux, macOS); `pub fn sync<R: Runtime>(app: &AppHandle<R>)` (background thread; record `{ written: Vec<String>, target: String, plan_hash: String }` — unchanged plan and target → nothing to do); `pub fn refresh<R: Runtime>(app: &AppHandle<R>)` (forces a rewrite); `#[tauri::command] menus_status() -> { supported, on, modules: usize, entries: usize }`, `#[tauri::command] menus_refresh()`.
- Settings row (computers, when `menus_status().supported`): title "Right-click menu entries", text "Modules can add entries to the file manager's right-click menu, such as BloodZip's Extract here. Portable copy: off by default so nothing is left on this computer." (second sentence only in portable copies), stores `files.menu`, then `menus_refresh` after 300 ms.

- [ ] **Step 1: Write the failing tests**: `wanted_follows_setting` (no setting → on; portable → off; `files.menu: false` → off); `sync_plan_is_stable` (the same modules twice → the same record hash; a module removed → its entries in the "to remove" list).
- [ ] **Step 2: Write the end-to-end check** (`menu-e2e/run.sh`, Linux, debug build, `dbus-run-session -- xvfb-run`): a temporary `HOME`/`XDG_*`, stub `dolphin`/`nemo`/`thunar`/`nautilus`/`caja` on `PATH`, a test module installed in the app's data folder whose page stores what `onOpen` got (`BloodFlow.storage.set('got', …)`); start the app → the Linux files appear; run `bloodflow --menu testmod:act -- "Hänsel's \$file.txt" sub/` from a folder → the stored call has both items (the folder as a folder doc) and `how.menu === 'act'`; quit, set `files.menu: false` in settings.json, start again → the files are gone.
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement.** **Step 5: Run** → PASS (end-to-end needs `cargo build`, a few minutes).
- [ ] **Step 6: Commit** "Right-click entries follow installed modules and a Settings switch".

### Task 8: BloodZip's entries (in `/home/user/bloodzip`, after its opening half)

**Files:**
- Modify: `manifest.json` (`menu` as in the spec), `js/app.js`, `README.md`
- Test: `scratchpad/bz-ui/check-menu.mjs` (stand-in app, as `check-make.mjs`)

**Interfaces:**
- Consumes: SDK `files.onOpen(fn(docs, how))`, `doc.parent`; BloodZip's opening half (commit 8a803d9 in `js/app.js`): `handOver(items, how)` (archives open, the rest is listed), `sortOut(items)` → `{ archives: [{ name, parts, missing, single }], rest }`, `openArchive(arch, how)` → `cur` (`cur.a` the opened archive), `takeOut(entries, { folder, sub })` → `{ files, bytes, skipped, where }` (asks Replace / Keep both / Skip / Cancel for names already there), `addFolderDoc(doc)`, `freeName(path, taken)`, `existing(folder, paths)`; the making half: `make()` (this task splits out `makeInto(folderDoc, name, setting)` for Make here).
- Produces: `onOpen` handling: `how.menu` `add` → items listed (folders walked); `make-here` → one item: its name without the ending, several: `parent.name`; written into `parent`, "(2)" when taken; `open` → `openArchive` (parts: `.bfza.002…` found in `parent`); `extract-here` → `extractAll(a, parent)`; `extract-folder` → `extractAll(a, parent, uniqueFolderName(parent, archive name without .bfza/.bfza.001))`; several archives one after another; the result line says where things went.

- [ ] **Step 1: Write the failing checks**: in the stand-in app, deliver `onOpen` calls with `how.menu` and `parent` (a stand-in folder): `make-here` on `notes.txt` → `notes.bfza` in the folder, checked; again → `notes (2).bfza`; `extract-here` on it → `notes.txt` already there → the Keep both choice gives `notes (2).txt`; `extract-folder` → `notes/notes.txt`, then `notes (2)/…`; `open` on `pack.bfza.001` with `.002`/`.003` in the folder → the archive view lists its files; `add` with a folder document → its files listed with their folder.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; `node --test tests/*.test.mjs`; `check-make.mjs`; `node scripts/validate-module.mjs /home/user/bloodzip` → OK.
- [ ] **Step 5: Commit** "BloodZip: right-click entries (add, make here, open, extract here, extract to a folder)".

### Task 9: Version 1.2.9, guide and release notes

**Files:**
- Modify: the version files, `.github/release-notes.md` (what to try on each system), `AI_GUIDE.md` (manifest `menu`, SDK `onOpen(fn(docs, how))` and `doc.parent`, the 1.2.9 paragraph; the BloodZip catalog entry on `main` when it is published)
- [ ] **Step 1:** Write them; full cargo suite, unit tests, `drop-ui`, `menu-ui` and `menu-e2e` checks pass.
- [ ] **Step 2: Commit** "App 1.2.9: right-click menu entries for modules"; push the working branch. Releasing 1.2.9 and publishing BloodZip wait for the user's yes.
