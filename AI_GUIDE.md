# The BloodFlow Program: guide for AI agents

Read this whole file before you change the app or create a module. It is the source of truth for how the project works.

> **Your duty when you add or change a module:** update the [Module catalog](#module-catalog) at the end of this file, on the `main` branch, in the same change that edits `modules/registry.json`. Describe what the module does and give all the details listed in the catalog template. Never delete another module's entry; edit only your own.

---

## 1. What the program is

The BloodFlow Program ("BloodFlow") is a small, modular app hub for every major platform:

| Platform | Builds | Notes |
| --- | --- | --- |
| Windows 10/11 | x64, arm64 | NSIS `.exe` and `.msi` installers, plus a portable `.zip` |
| macOS 10.15+ | universal (Apple silicon + Intel) | `.dmg`, plus a portable `.zip` |
| Linux | x86_64, aarch64 (arm64), armv7 (armhf) | `.AppImage` (x86_64, aarch64), `.deb`, `.rpm`, plus a portable `.tar.gz` |
| Android 7+ | arm64-v8a, armeabi-v7a, x86, x86_64 in one universal APK, plus an AAB | Also runs on **Android XR** headsets as a Home Space panel |
| iOS / iPadOS 14+ | arm64 | Unsigned `.ipa` for sideloading (AltStore, Sideloadly). App Store builds need an Apple Developer account. |

The base app does very little on its own:
- It shows installed modules and a widget board.
- It downloads, updates and removes modules from the **module library**.
- It owns settings, themes, shortcuts, widgets and app updates.

Each feature is a **module**. A module is downloaded from inside the app, stored on the device, and **only loaded while the user has it open**. On open, the app creates an iframe for it; on close, the iframe is destroyed. Widgets load only while visible.

Technology: [Tauri 2](https://v2.tauri.app) (Rust backend + system web view). The UI is plain HTML/CSS/JavaScript with no build step. Modules are web pages (HTML/CSS/JS) that use the BloodFlow SDK.

## 2. Repository and branch model

| Branch | Contains |
| --- | --- |
| `main` | The main app, this guide, the module registry (`modules/registry.json`), the module template and tooling. |
| `<module-id>` (e.g. `bloodnotes`) | **One module per branch.** It is an orphan branch that holds only that module's files at its root. The branch name is the module id. |
| `claude/*` and other branches | Work in progress. |

Layout of `main`:

```
AI_GUIDE.md                 this file (keep it current)
README.md                   for people
LICENSE                     licence of the MAIN APP ONLY (see §9)
package.json                Tauri CLI + helper scripts (npm run ...)
modules/registry.json       the official module library (list of module branches)
module-template/            starting point for new modules (GPL-2.0)
scripts/
  new-module.mjs            create a module folder from the template
  module-icon.mjs           build a module icon in the house style from a glyph
  validate-module.mjs       check a module before publishing (run it!)
  pack-module.mjs           zip a module for side-loading
  prepare-android.mjs       re-apply Android XR + signing changes to gen/android
  make-portable.mjs         CI: build portable packages
tools/bloodconvert/          build the BloodConvert module from p2r3/convert (patch, assemble, bridge); used by
                            .github/workflows/bloodconvert-sync.yml
src/                        the app UI (served from the app bundle)
  index.html, widget.html   main window, desktop widget window
  css/app.css, css/widget-host.css
  js/app.js                 boot, routing, theme/nav application
  js/api.js                 Tauri invoke wrapper (+ browser mock for UI work)
  js/state.js               settings, installed modules, registry, palettes
  js/theme.js               palettes, colour scopes, contrast helpers
  js/bridge.js              postMessage bridge between the app and module/widget iframes
  js/drawer.js              compact navigation (corner menu button + drawer)
  js/actions.js             install / update / remove / shortcuts
  js/views/*.js             modules (home + widget board), library, settings, colours, runner
  js/widget-host.js         desktop widget window logic
  sdk/bloodflow.js|.css     THE MODULE SDK, served to modules at /_sdk/ (GPL-2.0)
  fonts/                    Archivo variable font (SIL OFL 1.1)
  assets/logo.svg           the main logo
src-tauri/                  Rust backend
  src/lib.rs                app setup, commands, window creation, single-instance, autostart
  src/modules.rs            manifest, registry, download/install/update/remove, module storage
  src/protocol.rs           bfmod:// protocol that serves module files and the SDK
  src/widgets.rs            desktop widget windows, Android widget bridge, navigation helpers
  src/windows.rs            computers: which window files from outside open in (an idle one or a new window-<n>)
  src/shortcuts.rs          desktop / start-menu / home-screen shortcuts per platform
  src/update.rs             app self-update (Tauri updater) and GitHub-release checks
  src/paths.rs              data folders and portable mode
  src/icons.rs              SVG -> PNG/ICO/ICNS rendering for shortcuts and widgets
  plugins/native/           Tauri plugin: Android shortcuts, launch intents, home-screen widgets (Kotlin)
tests/e2e/                  end-to-end test of the real desktop app (Linux, tauri-driver)
  gen/android/              generated Android project (committed; patched by prepare-android.mjs)
  tauri.conf.json           app config (version, identifier, bundles, updater public key)
.github/workflows/          ci.yml (checks), release.yml (all platforms + GitHub release)
```

## 3. Rules every module must follow

1. **Name**: the display `name` must contain "Blood" or "Bleed", for example BloodNotes, Bloodline Radio or Bleeding Edge News. The validator enforces this.
2. **Id = branch name**: 2–48 characters, lowercase letters, digits and dashes, no dash at either end (for example `bloodnotes` or `bleeding-edge`).
3. **One orphan branch per module**, named after the id. It holds only the module's own files, at the branch root.
4. **Licence: GNU GPL v2.0.** Every module branch has a `LICENSE` file containing the full GPL-2.0 text, and `"license": "GPL-2.0-only"` (or `"GPL-2.0-or-later"`) in its manifest. The main app's licence does **not** apply to modules.
5. **Icon**: an SVG inspired by the main logo that also shows what the module does. Use `scripts/module-icon.mjs`, which keeps the logo's star and blood-red disc and puts your glyph in the centre. Use only the logo colours (`#000000`, `#9a0202`, `#ff6b00`, `#ff2100`, `#ff0000`).
6. **Works on every supported platform**: Windows, macOS, Linux, Android (including XR) and iOS; mouse, touch and keyboard; small phones up to large desktops.
   - Only use standard web APIs.
   - Do not rely on Node.js, native binaries, or platform-specific paths.
   - Test in a narrow (360 px) and a wide window.
7. **Works offline**: bundle every script, style, font and image in the module. Do not load code from CDNs. Network APIs for data are fine; handle the offline case.
8. **Use the SDK** (`/_sdk/bloodflow.js`) for storage, theme, settings, widgets and toasts. Do not use `localStorage` for important data: SDK storage is per module, survives updates, is removed with the module, and lives in the portable folder in portable mode.
9. **Respect the theme**: use the `--bf-*` CSS variables; never hard-code page colours. Mark your top bar `.bf-header` (or bottom bar `.bf-footer`) so the phone corner menu button never covers it.
10. **Stay small and light**: no background work when closed, because a closed module is unloaded. Store timestamps instead of running timers.
11. **Validate before publishing**: `node scripts/validate-module.mjs <folder>` must print `OK`.
12. **Document it**: add or update your entry in the [Module catalog](#module-catalog) of this file.

## 4. Module format

A module is a folder (the root of its branch):

```
manifest.json      required
index.html         entry page (name configurable)
icon.svg           icon (house style, see rule 5)
glyph.svg          source drawing for the icon (keep it so others can rebuild the icon)
LICENSE            full GNU GPL v2.0 text
README.md          what it does, for people
*.js, *.css, ...   anything else the module needs
widget-*.html      optional widget pages
.github/workflows/validate.yml   optional: validates the module on every push (see existing modules)
```

### manifest.json

```jsonc
{
  "id": "bloodnotes",                 // = branch name
  "name": "BloodNotes",               // contains Blood/Bleed
  "version": "1.2.0",                 // semantic version; bump it for every published change
  "description": "One or two sentences shown in the library.",
  "entry": "index.html",              // default index.html
  "icon": "icon.svg",                 // default icon.svg
  "author": "Name",
  "license": "GPL-2.0-only",
  "minAppVersion": "1.0.0",           // oldest BloodFlow version that can run it
  "permissions": [],                  // see below
  "platforms": ["all"],               // must stay "all" (rule 6)
  "widgets": [ /* see §6 */ ],
  "settings": [ /* see §7 */ ],
  "fileTypes": [ /* app 1.2.0+, see below */ ],
  "opens": { /* app 1.2.0+, see below */ }
}
```

`permissions` (shown to users; some unlock features):
- `camera`, `microphone`: the module frame may use `getUserMedia` (the OS still asks the user once).
- `screen`: `BloodFlow.screen.*` and `getDisplayMedia` in the frame.
- `media`: `BloodFlow.files.knownFolders()` (Pictures, Videos ... on desktops) and `BloodFlow.media.query()` (the phone's photo library).
- `files`, `network`, `location`: informational.

`fileTypes` (*app 1.2.0+*): document types the module owns. BloodFlow opens them when the user double-clicks them,
registers them with Windows and Linux when the module is installed, and declares them in the macOS/iOS/Android
builds (those need an app release to add a new type: add it to `src-tauri/tauri.macos.conf.json`,
`tauri.ios.conf.json` and `scripts/prepare-android.mjs`). The same goes for `opens`: Windows and Linux
expand `image/*`, `video/*`, `audio/*` and `model/*` with the extension lists in `src-tauri/src/mime.rs`
(`IMAGE_EXTS` …), macOS and iOS declare those groups in their configs, and Android takes every MIME type of
those groups plus, for files that other apps hand over as `application/octet-stream` (types phones do not
know by name: .jxl, .jxr, .heic, .mkv, .ts, .rm, .mxf, .ac3, .dts, .thd …), the extension list of
`prepare-android.mjs` (90 extensions): six `pathPattern`s per extension (Android's `.*` stops at the first
dot, so one per number of dots before it: folders like `com.whatsapp`, names like `Photo 08.01.bgsi`) plus a
`pathSuffix` (Android 12+), once in a filter with `mimeType="*/*"` and once without (Android matches an intent
that has a type only against filters with types, and one without a type only against filters without).
*App 1.2.5:* file managers that give neither a name nor a type are matched too. Samsung's My Files opens files
it does not know as `content://0@media/external/file/<id>` with an empty type, so MediaStore filters (host
`media`, paths `/external/file/`, `/external_primary/file/`, `/*/file/`, `/*/downloads/`, with and without
`*/*`) and an `application/octet-stream` filter list BloodFlow for every file such apps open. `open_from_os`
then asks for the real name and type (native `uriInfo`). A file that no installed module opens
(`docs::handled_by_modules`: `fileTypes` extensions, `opens.extensions`, `opens.mime` including `*/*`) is not
imported. It is queued instead (`doc_take_unhandled`, event `docs-unhandled`) and the window offers to open it
with another app (`doc_view_elsewhere` → native `viewElsewhere`: a chooser without BloodFlow, passing on read
access). The block starts with the comment `bloodflow-open-files <version>` and ends with
`<!-- /bloodflow-open-files -->`. When you change it (an extension or a filter), raise `OPEN_FILES` in the
script so that existing manifests are rebuilt. Then run `node scripts/prepare-android.mjs --no-icons`, check the
result with `bash scripts/check-android-filters.sh` (it runs Android's own `IntentFilter` matching from the
Android 16 framework jar against intents that file managers send, also without `pathSuffix` as on Android 11 and
older), and commit the manifest.

```jsonc
"fileTypes": [{
  "id": "bgsi", "name": "BloodGraphics Scalable Image", "extensions": ["bgsi"],
  "mime": "image/x-bgsi", "icon": "filetype-bgsi.svg",   // SVG shown by file managers
  "role": "editor",                                       // or "viewer" (preferred for plain opening)
  "preview": "png"                                        // the file is a PNG with the document inside (§5b): free thumbnails
}]
```

`opens` (*app 1.2.0+*): other files the module can open, e.g. `{ "role": "viewer", "mime": ["image/*", "video/*"], "extensions": ["blend"] }`; `"mime": ["*/*"]` offers the module for every file (BloodConvert does).
On Windows and Linux BloodFlow then appears under "Open with" for those types (it never takes over existing defaults;
the user can choose in Settings › Files). Settings › Files also picks which module opens a type when several can.
*App 1.2.3:* **Make BloodFlow the default** (Settings › Files; command `filetypes_make_default_all`) makes BloodFlow the
default for every type of the plan at once (own documents and every `opens` type of the installed modules): Linux with
`xdg-mime default`, or by writing `~/.config/mimeapps.list` itself when xdg-mime is missing; Windows by per-user class
defaults (HKCU) where Windows has no protected UserChoice, then the Default Apps page
(`ms-settings:defaultapps?registeredAppUser=BloodFlow`) for the protected ones; macOS with Launch Services
(`LSSetDefaultRoleHandlerForContentType`, all roles, for the type of each extension). Android has no such API: **Check
all** reads the current default per kind (`default_app`) and opens the settings page of the app that has it.
*App 1.2.7:* **a window for each file from outside (computers).** Files opened from outside while BloodFlow runs (a
second launch with paths, through single-instance; macOS `RunEvent::Opened`) go through `docs::open_from_os` →
`windows::target_for_files`: the main window when no BloodFlow window is open or Settings › Files › "Open files from
other apps in a new window" (`files.newWindow`, on by default) is off; else the window in front if it is idle, or another
idle one (windows report `window_busy` on every route change: busy = a module runs), else a new `window-<n>`
(`windows::open_window`: the main window's `window_builder`, 32 px below and right of the window in front, titled
"<file> — The BloodFlow Program"). Opened files are queued per window label (`DocStore::take_opened(label, page)`: a
reloaded page of the same window gets them again for 30 s, another window never) and `docs-opened` goes to that window
only. "Open in…" between modules stays in its window. Module launches (`--module`, shortcuts) and desktop widget routes go
to the main window only (`launch::for_window`). Windows take over settings another window saved (`adoptSettings` on
`settings-changed`: compared with sorted keys, since serde_json sends them back sorted; the same object is kept, open views
hold it) and refresh the installed modules on focus. Capability `default.json` covers `window-*`. Tests: `cargo test`
(`windows::tests`, `docs::tests::each_window_takes_only_its_own_files`, `launch::tests::only_the_main_window_takes_a_launch`)
and `tests/e2e/windows-e2e.mjs` (13 checks on the real app; `BLOODFLOW_E2E=windows bash tests/e2e/run-linux.sh`).

Unknown fields are kept and ignored, so you may add your own metadata.

### How the app serves a module

Files are served by the `bfmod` protocol. The host differs per platform; module code never needs to know it:
- macOS, Linux, iOS: `bfmod://localhost/<id>/<path>`
- Windows, Android: `http://bfmod.localhost/<id>/<path>`

Use **relative URLs** for your own files and **absolute `/_sdk/...`** for the SDK:

```html
<link rel="stylesheet" href="/_sdk/bloodflow.css" />
<link rel="stylesheet" href="style.css" />
<script src="/_sdk/bloodflow.js"></script>
<script src="app.js" defer></script>
```

The module runs in a sandboxed iframe (`allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-pointer-lock`) on a different origin than the app. It has **no** access to Tauri APIs; everything goes through the SDK message bridge. Clipboard, fullscreen, autoplay, geolocation, screen wake lock and (app 1.2.3+) the motion sensors (`accelerometer`, `gyroscope`, `magnetometer`, for `deviceorientation`/`deviceorientationabsolute` compasses) are delegated with `allow=`; camera, microphone and display capture only when the manifest lists those permissions. The OS may still ask the user.

Documents the user opens are served at `<base>/_doc/<token>/<name>` (byte ranges supported, so `<video>` seeks); a folder token serves the files inside it at `<base>/_doc/<token>/<relative path>`. Tokens are unguessable and last until the app quits.

## 5. The SDK (`/_sdk/bloodflow.js`)

All functions return promises unless noted. Call `await BloodFlow.ready()` first.

| API | Purpose |
| --- | --- |
| `BloodFlow.ready()` | Resolves `{ module, app, theme, widget }` once the app has answered. |
| `BloodFlow.inApp` | (sync) `true` inside BloodFlow, `false` when opened directly in a browser (dev mode). |
| `BloodFlow.storage.get(key, fallback)` / `.set(key, value)` / `.remove(key)` / `.keys()` / `.clear()` | Per-module persistent storage. Values must be JSON. Max 64 MB per module. |
| `BloodFlow.storage.onChange(fn)` | `fn({ key, value })` when another view of the same module (a widget or the module) writes; `key` is `null` after `clear()`. |
| `BloodFlow.settings.get(key)` / `.all()` / `.onChange(fn)` / `.open()` | Values of the settings you declared in the manifest (§7); `open()` jumps to them in the app's Settings page. |
| `BloodFlow.theme.current()` / `.onChange(fn)` | (sync) palette object; the SDK already applies it to the CSS variables below. |
| `BloodFlow.widget` | (sync, after ready) `null` in the full module, `{ id, name, size, surface: 'board' \| 'desktop' }` inside a widget. |
| `BloodFlow.widgets.update(widgetId, data)` | Data for the **native Android home-screen** widget: `{ title, value, subtitle, endsAt, doneText }`. Does nothing elsewhere, so call it freely. |
| `BloodFlow.openModule()` | From a widget, open the full module in the main window. |
| `BloodFlow.toast(message, { kind: 'info' \| 'error' })` | Short message at the bottom of the app. |
| `BloodFlow.setTitle(text)` | Title in the module bar (desktop sidebar mode). |
| `BloodFlow.openUrl(url)` | Opens `http(s)://`, `mailto:` or `tel:` links with the system. |
| `BloodFlow.files.download(name, url, { method, body, headers, resume })` | *(app 1.1.0+)* The app downloads a URL straight to a file in the module's private folder (no size limit through the bridge, up to 4 GB, identifies as `BloodFlow/<version>`). Returns `{ status, bytes }`: **check `status`** (200, or 206 for a `Range` you asked for); other answers are saved too. A single `Range: bytes=a-b` header downloads part of a file. *(1.2.2+)* `resume: true` continues an interrupted download from its `.part` file (also for your own range); with 1.2.1 and older the SDK gave up waiting after 30 seconds while the app went on, so wait for `files.onProgress` with `received === total` there. |
| `BloodFlow.files.cancelDownload(name)` | *(1.2.2+)* Stops a running `files.download` of that file (its `.part` is removed). |
| `BloodFlow.files.write(name, data)` / `.read(name, as)` / `.list(prefix)` / `.remove(name)` / `.usage()` | *(1.1.0+)* Large data on disk, e.g. offline maps. `data` = string, ArrayBuffer or typed array (Blob too from 1.2.1; on 1.2.0 a Blob is written as `{}`, so convert it with `blob.arrayBuffer()` first); `as` = `'text'`, `'json'`, `'arrayBuffer'` or `'blob'`; `remove` also removes whole folders. Names: letters, digits, `. _ - /`. Files are deleted with the module's data. **Android, app 1.2.1 and older:** every file written with `files.write`, `files.saveAs` or `files.saveTo` came out as a text list of numbers (`[137,80,78,…]`, how Tauri sends bytes as JSON there). 1.2.2 sends bytes in base64 parts and turns such module files back into bytes once; documents the user saved elsewhere are repaired by the modules when opened (`BFDoc.fix`, §5b). |
| `BloodFlow.files.url(name)` *(ranges)* | `fetch(url, { headers: { Range: 'bytes=a-b' } })` answers 206 with at most 8 MB at a time: loop until you have all bytes (BleedingMaps reads multi-GB map files this way). |
| `BloodFlow.files.url(name)` | *(1.1.0+)* (sync) URL of a file for `fetch()`, `<img>`, `<video>`; served at `<module>/~files/<name>`. |
| `BloodFlow.files.onProgress(fn)` | *(1.1.0+)* `fn({ name, received, total })` while `files.download` runs. |
| `BloodFlow.net.fetch(url, { method, body, headers })` | *(1.1.0+)* Small web request made by the app (max 16 MB, no CORS limits, BloodFlow user agent). Returns `{ status, contentType, body, json() }`. |
| `BloodFlow.location.available()` / `.get(opts)` / `.watch(fn, opts)` | *(1.1.0+)* GPS on Android/iOS (native), system location on desktop. `opts = { highAccuracy, timeout, maximumAge }`; `watch` resolves to a `stop()` function and calls `fn(position, error)`; position = `{ lat, lon, accuracy, altitude, altitudeAccuracy, heading, speed, timestamp }`. Watches stop automatically when the module or widget closes. |
| `BloodFlow.files.pick({ accept, multiple, folder, title })` | *(1.2.0+)* The system file picker. `accept`: `['image/*', '.bgsi', 'model/*', ...]`. Resolves to documents `{ token, name, mime, kind, size, modified, url, stream, writable, folder, path }` (`path` only on desktops). `folder: true` (desktop) shares a whole folder. |
| `doc.stream` | *(1.2.1+)* Address for `<video>` and `<audio>`: use `doc.stream \|\| doc.url`. Linux (WebKitGTK) cannot play media from the app's `bfmod://` addresses, so there `stream` is the same file on a loopback port (`http://127.0.0.1:<port>/_doc/...`, byte ranges, CORS `*`, so frames can be drawn to a canvas with `crossOrigin = 'anonymous'`); elsewhere it equals `url`. Folder items (`folder.list`/`.scan`) have it too. Keep using `url` for `fetch()` and `<img>`. With 1.2.0 on Linux, load the file into a Blob URL instead. |
| `BloodFlow.files.saveAs(data, { name, types: [{ name, extensions }] })` | *(1.2.0+)* Save dialog (Android: system "create document"; iOS: BloodFlow's folder in the Files app). `data` = Blob, ArrayBuffer, typed array or string. Resolves to a document, or `null` if cancelled. |
| `BloodFlow.files.saveTo(doc, data)` | *(1.2.0+)* Overwrite a document opened or saved before (written safely: new file first, then swapped in; Android writes back to the original document). |
| `BloodFlow.files.onOpen(fn)` | *(1.2.0+)* `fn([doc])` for files opened with BloodFlow (double-click, Open with, Android share/view, macOS/iOS open) or handed over by another module. Files that arrived before the module started are delivered once `fn` is registered. |
| `BloodFlow.files.openWith(doc, { module, role })` / `.handlers(doc)` | *(1.2.0+)* Hand a document to another module (or the best one for its type); list the modules that can open it (`[{ id, name, role }]`, your own module included). Plain opening (double-click, Open with, share) goes to the user's choice in Settings (per extension or per kind of file), else to **BleedingGallery** when it is installed and handles the file, else to a module whose role matches (`viewer`), else to the module that owns the type. |
| `BloodFlow.files.keep(doc, name)` / `.share(name)` | *(1.2.0+)* Copy a document into the module's files; turn one of the module's files into a document (to hand it to another module). |
| `BloodFlow.files.folder.list(doc, path)` / `.scan(doc, kinds, limit)` / `BloodFlow.files.knownFolders()` | *(1.2.0+)* Browse a shared folder; find all images/videos/audio/models in it; the user's standard folders (needs `media`). |
| `BloodFlow.files.folder.open(doc, path)` | *(1.2.1+)* A file inside a shared folder as a document of its own, for `media.decodeImage`, `files.openWith` or `files.saveTo` (writable when the folder is). |
| `BloodFlow.files.remember(doc)` / `.remembered()` / `.forget(doc)` | *(1.2.1+)* Keep a folder or file the user picked shared with your module after BloodFlow restarts (desktop). `remembered()` returns fresh documents each start; removing the module with its data forgets them. |
| `BloodFlow.media.query({ kinds, offset, limit, extensions })` / `.thumbnail(doc, size)` | *(1.2.0+, needs `media`)* Android library (newest first) and system thumbnails. **Each entry is the document itself** (`token, name, mime, kind, size, modified, url, stream, …`, usable wherever a doc is) with `width`, `height`, `duration` (s), `folder` (the album, e.g. "Camera") and `taken` (**seconds**) added; there is no `entry.doc` (BleedingGallery before 1.3.1 read `entry.doc` and the library never opened). `kinds`: `image`, `video`, `audio` (audio and items without a readable path from 1.2.2; such items are copied when opened). *(1.2.2+)* `extensions: ['bgsi', 'glb', …]` adds other files, which Android only shows with "All files" access. Rejects with `unsupported` on other platforms (use folders there). |
| `BloodFlow.media.access()` / `.requestAccess({ allFiles, settings })` | *(1.2.2+, needs `media`)* Android: `{ media: 'granted' \| 'partial' \| 'denied', audio, allFiles, allFilesPossible }` (`null` elsewhere); ask for the photo/video/music permissions, open Android's "All files access" page (`allFiles`) or the app's settings page (`settings`, after two refusals Android stops asking). With All files access, `files.knownFolders()` also lists the phone's Camera, Pictures, Videos, Music, Downloads and Documents folders and `files.pick({ folder: true })` works on Android. App 1.2.3 adds `recordings`, `appmedia` (Android/media, where messaging apps keep pictures), `storage` (the whole phone storage, name "Phone storage") and `volume:<uuid>` for each memory card or USB drive (named by Android, e.g. "SD card"); these entries carry `volume: true` (`storage` and `volume:*`). Android/data and Android/obb stay closed to every app. |
| `BloodFlow.media.canDecode()` / `.decodeImage(doc)` | *(1.2.0+)* Decode a picture with the OS codecs (WIC, ImageIO, gdk-pixbuf, Android) into a PNG document: HEIC, camera RAW, JPEG XR on Windows, ... |
| `BloodFlow.screen.capabilities()` | *(1.2.0+, needs `screen`)* `{ screenshot, recordWebview, recordNative, audio, note }`. |
| `BloodFlow.screen.screenshot()` | *(1.2.0+)* PNG document of the whole screen (Windows GDI, macOS `screencapture`, Linux X11/portal, Android MediaProjection). |
| `BloodFlow.screen.getStream({ audio })` | *(1.2.0+)* `getDisplayMedia` in the module frame (Windows, Linux portal); record it yourself (WebCodecs/MediaRecorder). |
| `BloodFlow.screen.startRecording({ audio })` / `.stopRecording()` | *(1.2.0+)* The app's own recorder (macOS `screencapture`, Linux `ffmpeg` on X11, Android MediaProjection). `stopRecording()` resolves to the video document. |
| `BloodFlow.close()` | Back to the module list. |
| `BloodFlow.app()` | `{ version, platform, arch, mobile, portable }` |

Use of the APIs marked *1.1.0+* or *1.2.0+* requires that `minAppVersion` in the manifest. Newer ones (*1.2.1+*, *1.2.2+*) can be used with a check (`if (BloodFlow.media.access)`) when the module should still run on older apps.

**Zoom:** modules are never zoomed as a page (app 1.2.2+: `touch-action: pan-x pan-y` on every module page, Ctrl + scroll and WebKit gestures are ignored, the Android web view's zoom is off). Pinching and Ctrl + scrolling are yours: give zoomable elements `touch-action: none` and handle pointer events and `wheel`.

## 5b. Document files (`.bgsi`, `.bgmm`, `.bmproj` and new module formats)

Module documents are **PNG files with the document inside**, written by `lib/bfdoc.js` (on the `bloodgraphics`
branch; copy it into your module). The PNG picture is the document's preview, so Windows Explorer, macOS Finder,
Linux file managers and image viewers show thumbnails without any extra software. Layout:

- `IHDR`, then `bfHd` (private chunk: container version byte + packed header `{ format, version, minReader, app, module, created, modified, codec, size, crc }`), then the preview's `IDAT`, then one or more `bfDt` (the packed document, `lzma` or `deflate`), then `IEND`.
- Files saved without a preview are `BFDC` + container version + header + data.
- The data is BFON (`BFDoc.pack`): JSON-like values plus typed number streams (delta/zig-zag varints, floats, bytes). Store similar numbers together in streams.
- Versioning: register the format with `BFDoc.register(name, { current, minReader, encode, decoders: {1: ...}, upgrades: {1: doc => doc} })`. **Never change what an existing version number means.** To change the layout, add decoder `n+1`, an upgrade from `n`, and raise `current`; keep the old decoders forever so old files still open. Set `minReader` to the oldest version that can still read the new files (readers that are older refuse with a clear message); it may be a function `doc => n` when only some documents need the newer reader (BloodGraphics: `4` only for documents with smooth pictures, `3` only for documents with mosaics, which version 3 stores more compactly; documents without them stay readable by version 1 readers).
- `BFDoc.sniff(bytes)` tells documents, plain PNG, SVG, JPEG, `.blend`, `.glb` ... apart without trusting the extension.
- **Phones:** file managers and galleries on Android only show pictures of files whose name ends in `.png`. Modules save documents there as `name.bgsi.png`, `name.bgmm.png`, `name.bmproj.png` (a setting, on by default); the app treats `<name>.<bgsi|bgmm|bmproj>.png` as that document type everywhere (routing, kinds, MIME), so check the extension that way (`/\.(bgsi|bgmm|bmproj)\.png$/`) and also sniff plain `.png` files: a document may have lost its inner extension.
- **Damaged files:** `BFDoc.fix(bytes)` returns `{ bytes, repaired }` and `BFDoc.unlist(bytes)` the bytes of a file that an Android app 1.2.1 saved as a text list of numbers; `read`, `sniff` and `open` do this themselves and report `repaired: true` (and `bytes`), so write the repaired bytes back with `files.saveTo` when the document is writable.
- Previews: `BFDoc.makePreview(draw, { width, height, size, style: 'film' | 'plain' })` draws the film-strip frame and the BloodFlow star (VLC-style) and writes a compact palette PNG.
- `BFDoc.decodePng(bytes)` returns `{ width, height, data }` with the exact values stored in a PNG (every colour type, bit depth and interlacing; no colour management or premultiplied alpha, unlike a canvas).

**CSS variables** set by the SDK (always use these): `--bf-bg`, `--bf-surface`, `--bf-surface-2`, `--bf-text`, `--bf-muted`, `--bf-border`, `--bf-accent`, `--bf-accent-text` (accent that is readable as text), `--bf-on-accent` (text on accent fills), `--bf-accent-2` (highlight/focus), `--bf-danger`, `--bf-success`, `--bf-font`, `--bf-radius`, and the layout insets `--bf-inset-top/-bottom/-left/-right`.

Attributes on `<html>`:
- `data-bf-theme`: `light`, `dark`, `oled`, `custom` or `system`.
- `data-bf-scheme`: `light` or `dark`.
- `data-bf-widget`: `board` or `desktop`, inside widgets.
- `data-bf-corner`: set when the compact menu button is shown.

**Ready-made classes** in `/_sdk/bloodflow.css`:
- Controls: `.bf-btn`, `.bf-btn.primary`, `.bf-btn.quiet`, `.bf-input`, `.bf-card`, `.bf-muted`
- Layout: `.bf-header`, `.bf-footer`
- Widgets: `.bf-widget`, `.bf-widget-title`, `.bf-widget-value`, `.bf-widget-sub`

The app's typeface, **Archivo** (variable weight 100–900, width 62–125%), is available as `var(--bf-font)`. Headings use `font-stretch: 72%; font-weight: 780`.

**Developing in a browser:** open the module's `index.html` from any static server that also serves `src/sdk` at `/_sdk/`. The SDK falls back to `localStorage` and the dark palette. Append `?widget=<id>` to a widget page to simulate widget mode.

## 6. Widgets

Modules may offer widgets: small views such as a clock or a pinned note. Declare them in the manifest:

```jsonc
"widgets": [
  {
    "id": "clock",                    // unique inside the module; same id rules as modules
    "name": "Clock",
    "description": "The time and date, large.",
    "entry": "widget-clock.html",     // an HTML page in the module
    "size": "wide",                   // "small" (1x1), "wide" (2x1) or "large" (2x2)
    "native": { "android": { "type": "clock" } }   // optional, see below
  }
]
```

Where widgets appear:

| Surface | Platforms | How it works |
| --- | --- | --- |
| **Widget board** on the Modules page | all | iframe of `entry`, created only while the board is visible |
| **Desktop widgets** | Windows, macOS, Linux | a small borderless window that shows `entry`, on the desktop below other windows (or pinned on top). It is restored at start, and the app can start at sign-in with only widgets showing. |
| **Home-screen widgets** | Android | a native Android widget drawn from `native.android.type`. Types: `clock` (live time and date, no updates needed); `text` (title, value, subtitle from `BloodFlow.widgets.update`); `countdown` (like `text`, with a live countdown to `endsAt`, a time in milliseconds since 1970); `image` *(app 1.1.0+)* (a picture the module draws: `{ title, subtitle, image }`, where `image` is a PNG data URL, about 400×200 px, e.g. `canvas.toDataURL('image/png')`). |
| iOS | (none native) | Apple allows home-screen widgets only through WidgetKit extensions, which need a paid Apple Developer account and signing. iOS uses the in-app widget board. |

Widget page rules:
- Use the SDK.
- Fill the frame with no scrolling: the `.bf-widget` class helps, and a widget's `html`/`body` are transparent.
- Make the whole widget open the module on click (`BloodFlow.openModule()`).
- Stay legible from 160 px to 400 px.
- Read shared data from storage and follow `storage.onChange` so the widget stays in sync with the module.
- Widgets have their **own colours** (users can theme widgets separately), so always use the CSS variables.

## 7. Module settings (shown in the app's Settings page)

Declare settings in the manifest. When the module is installed, they appear automatically in **Settings → Module settings → <your module>**, and they are removed with the module. Read them with `BloodFlow.settings`.

```jsonc
"settings": [
  { "key": "use24h", "type": "toggle", "label": "Use 24-hour time", "description": "Optional hint.", "default": false },
  { "key": "sound", "type": "select", "label": "Alarm sound", "options": [ { "value": "beep", "label": "Beep" }, { "value": "silent", "label": "Silent" } ], "default": "beep" },
  { "key": "minutes", "type": "number", "label": "Default minutes", "min": 1, "max": 600, "step": 1, "default": 5 },
  { "key": "name", "type": "text", "label": "Your name", "placeholder": "Optional", "maxLength": 40, "default": "" },
  { "key": "tint", "type": "color", "label": "Highlight colour", "default": "#9a0202" }
]
```

- Types: `toggle`, `select`, `number`, `text`, `color`.
- Keys: 1–48 characters from letters, digits, `_`, `.` and `-`.
- Values are stored in the module's storage under the reserved key `__settings`. Do not write that key yourself.

## 8. Themes, colour scopes and navigation (app side)

- Theme modes: Match system, Light, Dark (neutral greys), OLED black, and Custom (every colour).
- **Colour scopes**: `app` → `modules` → `module:<id>`, and separately `app` → `widgets` → `widgets:<id>`.
  - Each scope follows its parent until the user changes it.
  - Any single colour can follow the parent, have its own value, or be linked to another colour (`"=bg"`).
  - Stored in `settings.theme.scopes`; resolved by `src/js/theme.js` (`paletteForScope`).
  - Every frame gets the palette of its own scope.
- **App icon style** (Settings → Appearance → App icon): dark, light, OLED black or see-through.
  - Android switches the launcher icon. The manifest has one `activity-alias` per style; `scripts/prepare-android.mjs` writes them.
  - Windows and Linux change the window/taskbar icon, and macOS the Dock icon, while the app runs.
  - iOS is not supported. Code: `src-tauri/src/appicon.rs`.
- **System bars (Android)**: Android draws apps edge to edge. The native bridge measures the status bar, navigation bar and keyboard and sets `--sys-top/bottom/left/right`. The app's `--safe-*` variables use them, and the module area is padded by them, so modules never sit under the status bar.
- **Navigation**:
  - Sidebar on desktop.
  - **Compact mode** on phones, tablets and narrow windows: one small menu button in a chosen screen corner opens a drawer, and the module bar is hidden so modules get the full screen.
  - The SDK tells modules where the button is (§5, `.bf-header`).

## 9. Licensing

- `LICENSE` on `main` covers **the main app only** (everything on `main` except `module-template/`, `src/sdk/` and `src/fonts/`).
- **Every module is licensed under the GNU General Public License v2.0** (`GPL-2.0-only` or `GPL-2.0-or-later`), with the full text in the module's `LICENSE` file.
- `module-template/` and the module SDK (`src/sdk/bloodflow.js`, `src/sdk/bloodflow.css`) are GPL-2.0 so modules can use them freely. Modules **load the SDK from the app** (`/_sdk/...`); do not copy it into a module.
- The bundled Archivo font is SIL Open Font License 1.1 (`src/fonts/OFL.txt`).

## 10. How to create and publish a module (step by step)

```bash
# 0. Work from a clone of main
git clone https://github.com/GMWester/TheBloodFlowProgram && cd TheBloodFlowProgram && npm ci

# 1. Create the module from the template (id must equal the future branch name)
node scripts/new-module.mjs bloodtimer "BloodTimer" ../bloodtimer

# 2. Build it: edit manifest.json, index.html, app.js, style.css, widgets, settings, README.md
#    Draw glyph.svg (0-100 box, logo colours) and rebuild the icon:
node scripts/module-icon.mjs ../bloodtimer/glyph.svg ../bloodtimer/icon.svg --title "BloodTimer"

# 3. Validate (must print OK)
node scripts/validate-module.mjs ../bloodtimer

# 4. Test inside the app. Either:
#    a) Settings > Modules > "Install a module from a file or link" with the folder path or a zip
#       (node scripts/pack-module.mjs ../bloodtimer), or
#    b) point "Module library address" at a local registry.json whose folder contains <id>/ subfolders.
npx tauri dev            # runs the app from source (desktop)

# 5. Publish on its own orphan branch named after the id
cd ../bloodtimer
git init -b bloodtimer && git add -A && git commit -m "BloodTimer 1.0.0"
git remote add origin https://github.com/GMWester/TheBloodFlowProgram.git
git push origin bloodtimer

# 6. List it in the library: on main, add { "id": "bloodtimer", "branch": "bloodtimer" } to
#    modules/registry.json AND add your entry to the Module catalog below. Commit + push to main.
```

The app finds modules as follows:
- It reads `modules/registry.json` from `main` (`raw.githubusercontent.com`).
- It reads each module's `manifest.json` from its branch, to show its name, version and icon.
- It downloads the branch archive (`codeload.github.com/<repo>/zip/refs/heads/<branch>`), which it unpacks and validates.

A registry entry may override this:
- `repository`: a module hosted in another repo.
- `zipUrl`, `manifestUrl`, `iconUrl`: hosted elsewhere, for example release assets.

**Updating a module**: change it on its branch and **bump `version`**. Users see "Update" in the library, or it updates automatically if they enabled automatic module updates. Keep storage backwards compatible, or migrate old data on load.

**Removing a module from the library**: remove its registry entry. Users who installed it keep it.

## 11. How to change and release the main app

```bash
npm ci
npx tauri dev                       # run the desktop app from source
cargo test --manifest-path src-tauri/Cargo.toml
npx tauri build --debug --no-bundle # quick release-like build
bash tests/e2e/run-linux.sh         # 24 end-to-end checks of the real app (Linux, see tests/e2e/README.md)
```

- **Bytes from the web view to Rust:** never pass a `Uint8Array` to `invoke` for file data. Android has no request bodies on custom schemes, so Tauri turns it into a JSON list of numbers there (1.2.1 wrote those lists into files). Use `sendBytes(cmd, data, headers)` in `src/js/bridge.js` (base64 parts through `upload_part` on Android, raw elsewhere) and `docs::body_bytes(&app, &request)` in Rust.
- UI-only work can also run in a normal browser: serve the repo root and open `src/index.html`. `src/js/api.js` mocks the backend; mock data lives in `dev/registry.json` + `dev/modules/<id>/`, which are not committed.
- **Release**:
  1. Bump the version in **all three** places: `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json`.
  2. Push to `main`. `.github/workflows/release.yml` builds every platform and publishes `v<version>` as the latest GitHub release.
  3. The release includes installers, portable packages, the Android APK/AAB, the iOS IPA, and `latest.json` for the desktop auto-updater.
- **Updates** (Settings › Updates, `src-tauri/src/update.rs`), all downloaded and installed inside the app:
  - Windows setup.exe/.msi, macOS app, Linux AppImage, `.deb` and `.rpm`: the signed Tauri updater feed (`latest.json`); signatures are checked with the public key in `tauri.conf.json`.
  - If the feed has nothing for a build, the matching file of the newest release is downloaded with progress, checked against its `.sig` with the same key when there is one, and installed: setup.exe runs quietly (`/P /UPDATE` plus `/AllUsers` or `/CurrentUser`), `.msi` via `msiexec /passive`, `.deb`/`.rpm` via `pkexec`, AppImage and macOS `.app` are swapped in place.
  - Android: the APK goes through Android's package installer (`installApk` in NativePlugin.kt; the user confirms, and allows "install unknown apps" once). It installs over the old one because every release is signed with the same keystore.
  - Portable copies download the new portable package and replace themselves (`.bloodflow-old` leftovers are deleted at the next start).
  - iOS only gets a link (apps cannot install apps).
- **Windows installers**: setup.exe offers "Anyone who uses this computer" (Program Files, admin) or "Only for me" (`installMode: both`); "Only for me" is the default because versions before 1.2.0 installed per user. `src-tauri/windows/installer-hooks.nsh` marks all-users installs so updates and the uninstaller find them, and removes BloodFlow's per-user file type entries on uninstall. The `.msi` always installs for everyone.
- **Platform check**: `.github/workflows/platform-check.yml` builds Android, iOS, macOS and Windows (including the NSIS installer) on every `claude/**` push that touches `src-tauri/`, without publishing. Use it before releasing native changes.
- **Secrets** (repo Settings → Secrets → Actions), already configured:
  - `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`
  - `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
  - **Never replace the Android keystore or the updater key.** Installed apps could no longer update.
- **Android project**: `src-tauri/gen/android` is committed. If you regenerate it (`npx tauri android init`), run `npm run android:prepare` to re-apply the Android XR manifest entries and release signing.
- **Portable mode**: a file named `portable` (or `portable.txt`) next to the executable, AppImage or `.app` makes the app keep everything in `BloodFlowData/` beside it. See `src-tauri/src/paths.rs`.
- **Data locations** (installed mode), per user:
  - Linux: `~/.local/share/com.gmwester.bloodflow/`
  - Windows: `%APPDATA%\com.gmwester.bloodflow\`
  - macOS: `~/Library/Application Support/com.gmwester.bloodflow/`
  - Folder contents: `modules/`, `module-data/` (SDK storage), `module-files/<id>/` (SDK files), `captures/` (screenshots and recordings), `documents/`, `settings.json`, `shortcuts.json`, `desktop-widgets.json`, `filetypes.json` (what was registered with the system) and `cache/`.
- **Network access for modules**: modules may fetch with normal web APIs, or ask the app to fetch through `BloodFlow.net.fetch` and `BloodFlow.files.download`, which can reach any http(s) URL. Respect the usage policies of public services: identify yourself (the app sends a BloodFlow user agent), keep requests small and serial, and back off on HTTP 429 or 503.
- **Security model**: module iframes cannot reach Tauri IPC because the invoke key exists only in the main frame. The bridge in `src/js/bridge.js` takes the module id from the frame the app created, never from messages, so a module can only touch its own storage.
- **Adding a backend command**:
  1. Write it in the right `src-tauri/src/*.rs` file.
  2. Register it in `generate_handler!` in `lib.rs`.
  3. Add a mock in `src/js/api.js`.
  4. If modules need it, expose it through `src/js/bridge.js` and `src/sdk/bloodflow.js`, and document it in §5.
- Keep the SDK **backwards compatible**: published modules depend on it. Add things; do not rename or remove them.

## 12. Checklist before you push

- [ ] `node scripts/validate-module.mjs <module>` prints OK (modules)
- [ ] `cargo test --manifest-path src-tauri/Cargo.toml` passes, and `tests/e2e/run-linux.sh` passes for UI/backend changes (app)
- [ ] Tested narrow (phone) and wide (desktop), light and dark theme, compact navigation
- [ ] Version bumped (module manifest, or the three app version fields)
- [ ] Module is on its own orphan branch named after its id, with a GPL-2.0 `LICENSE`
- [ ] `modules/registry.json` and the Module catalog below updated on `main`

---

## Module catalog

Every module has one entry here. **AI agents: add your module's entry (copy the template) or update it when you change the module.** Keep entries factual and complete enough that another agent can maintain the module without reading all its code first.

<!-- Template, copy it below the last entry:
### <Name> (`<id>`)
- **Branch:** `<id>`; **version:** x.y.z; **licence:** GPL-2.0-only; **author:** …
- **What it does:** …
- **Files:** entry …, notable files …
- **Widgets:** id: name (size, Android type) and what it shows, or "none"
- **Settings:** key (type, default): meaning, or "none"
- **Storage keys:** key: shape and meaning
- **Platform notes:** anything that behaves differently per platform
- **Changelog:** x.y.z: what changed
-->

### BloodNotes (`bloodnotes`)
- **Branch:** `bloodnotes`; **version:** 1.0.0; **licence:** GPL-2.0-only; **author:** GMWester
- **What it does:** Plain-text notes that save as you type. The first line is the title. You can pin notes, search, and export all notes as one `.txt` file. Two-pane layout on wide screens, list/editor views on phones. Shortcuts: Ctrl/Cmd+N new note, Ctrl/Cmd+F search.
- **Files:** `index.html`, `app.js`, `style.css`, `widget-note.html`
- **Widgets:** `pinned`: "Pinned note" (wide; Android `text`). Shows the newest pinned note, or else the latest note. The module pushes title/snippet to the Android widget on every save.
- **Settings:**
  - `textSize` (select 14/16/19/22, default 16): editor font size
  - `sort` (select `updated`/`created`/`title`, default `updated`): list order (pinned first)
  - `confirmDelete` (toggle, default true): ask before deleting
  - `monospace` (toggle, default false): fixed-width editor font
- **Storage keys:**
  - `notes`: array of `{ id, text, pinned, created, updated }` (ms timestamps)
  - `current`: id of the open note
- **Platform notes:** none
- **Changelog:** 1.0.0: first release.

### BloodCalc (`bloodcalc`)
- **Branch:** `bloodcalc`; **version:** 1.1.0; **licence:** GPL-2.0-only; **author:** GMWester
- **What it does:** A scientific calculator and graphing tool with two tabs.
  - **Calculate:**
    - Expressions without `eval`; precedence and percent rules as before (`50+10%` = 55).
    - Trigonometry in degrees or radians, with the toggle top right; hyperbolic functions, logs, roots.
    - Integer functions: gcd, lcm, nCr, nPr, factorial and gamma, mod, isprime.
    - Statistics; hex, octal and binary literals; bitwise operations.
    - Variables `a = 5` and user functions `f(x) = …`.
    - Calculus and solving: `diff`, `integ` (adaptive Simpson, also infinite ranges), `solve` (Newton plus bracketing), `sum` and `prod`; `x^2 = 2` solves directly.
    - Whole results are also shown in HEX, OCT and BIN.
  - **Graph:**
    - Curve types: `y = f(x)`, `x = f(y)`, polar `r = f(θ)`, parametric `(x(t), y(t))`, and user functions.
    - Pan, wheel and pinch zoom, and tracing.
    - Automatic roots, extrema, y-intercepts and intersections.
- **Files:**
  - `index.html`, `app.js` (UI), `style.css`, `widget-calc.html`
  - `calc.js`, the engine (`window.BloodCalc`):
    - `run(src, env)` returns `{ kind: 'value'|'assign'|'fdef'|'solve', value, name }`
    - `evaluate(src, ans, env)`, `compileGraph(src, env)` returns `{ kind, fn }`
    - `format(v, { decimals, separator })`, `bases(v)`, `parse(src)`
    - `env = { vars, funcs, angle: 'rad'|'deg', ans }`
  - `graph.js`, the canvas graph (`window.BloodGraph`)
- **Widgets:** `quick`: "Quick calc" (wide; Android `text`). A one-line calculator using the stored variables, functions and angle unit; the Android widget shows the last result.
- **Settings:**
  - `decimals` (number 0–15, default 10)
  - `separator` (toggle, false)
  - `keepHistory` (toggle, true)
  - `showBases` (toggle, true)
  - `graphGrid` (toggle, true)
  - `keyPoints` (toggle, true)
  - `paramRange` (number, default 6.2832): t/θ range for polar and parametric curves
- **Storage keys:**
  - `history`: array of `{ e, v, label?, note? }`, newest first, max 200
  - `ans`: number
  - `vars`: `{ name: number }`
  - `funcs`: `{ name: "f(x) = …" }` (source, re-parsed on load)
  - `angle`: `'rad'` or `'deg'`
  - `tab`: `'calc'` or `'graph'`
  - `sci`: bool
  - `graph`: `{ list: [{ src, on }], view: { cx, cy, scale }, keyPoints }`
- **Platform notes:** none. The keyboard button (⌨) switches the input to the on-screen keyboard on phones.
- **Changelog:**
  - 1.1.0: graphing; new maths engine; scientific keypad; variables and functions; calculus; bases; statistics.
  - 1.0.0: first release.

### BloodClock (`bloodclock`)
- **Branch:** `bloodclock`; **version:** 1.0.0; **licence:** GPL-2.0-only; **author:** GMWester
- **What it does:**
  - Countdown timers (several at once, presets, pause/resume) and a stopwatch with laps (best and worst lap highlighted).
  - State is stored as timestamps, so timers keep counting while the module is closed. Timers that ended while it was closed are shown as finished.
  - The alarm sound and vibration play when a timer ends while the module is open.
- **Files:** `index.html`, `app.js`, `style.css`, `widget-clock.html`, `widget-timer.html`
- **Widgets:**
  - `clock`: "Clock" (wide; Android `clock`, a live TextClock). Time and date; follows the clock settings.
  - `next-timer`: "Next timer" (small; Android `countdown`). The soonest-ending running timer; the module pushes `endsAt` to Android whenever timers change.
- **Settings:**
  - `hourFormat` (select `auto`/`12`/`24`, default `auto`)
  - `showSeconds` (toggle, default false)
  - `sound` (select `beep`/`chime`/`silent`, default `beep`)
  - `vibrate` (toggle, default true)
  - `defaultMinutes` (number 1–600, default 5)
- **Storage keys:**
  - `timers`: array of `{ id, label, duration, endsAt | null, remaining, done }`
  - `stopwatch`: `{ startedAt | null, elapsed, laps: [ms] }`
  - `tab`: `timers` or `stopwatch`
- **Platform notes:** vibration only where `navigator.vibrate` exists (Android).
- **Changelog:** 1.0.0: first release.

### BloodGraphics (`bloodgraphics`)

- **Version:** 1.3.0 · **Needs app:** 1.2.0 · **Permissions:** `files`, `screen`, `camera` · **Branch:** `bloodgraphics`
- **Infinite zoom (1.3):** a drawing goes on forever when zoomed in. `doc.frames = [{ ox, oy, doc }]`: a zoom frame is a whole document (same layout: layers, items, its own `frames`) whose unit is 1/`BGSI.FRAME` (4096) of its parent's, placed at whole parent coordinates: parent point = (ox, oy) + frame point / 4096. A frame reaches `BGSI.FRAME_REACH` (256) parent units around its place; `BGSI.frameAt(doc, x, y)` finds the one for a point, `BGSI.newFrame(parent, ox, oy)` makes one with drawing layers mirroring the parent's (`layer.mirror` = the parent layer's id; a frame layer is hidden when its mirrored layer outside is, `rc.hiddenUp` / `BGSI.hiddenLayers`), `BGSI.frameUsed(f)`; empty frames are never saved. Every level keeps numbers small, so precision never runs out (frames are 4096× apart; a canvas path uses 32-bit floats, so a frame must not be drawn more than about 4 million device px across from one origin).
  - `BGSI.render` draws a document's frames after its layers at 1/4096 (`drawFrames`; frames under half a device pixel or off the drawing area are skipped; `frameBox` cached per frame by `doc.__rev`).
  - View (`js/view.js`): `V.path = [{ frame, parent }]` (outermost first); zoom past 512 CSS px per unit enters the frame under the middle of the screen (made when there is none) and divides the camera by 4096; below 1/32 (or with the middle more than the reach from the frame's origin) it leaves it (`V.reframe`, not while a tool is drawing: `V.busy`). `E.doc` is the document of the frame being edited and `E.root` the whole drawing (`E.enterDoc(doc)` switches, keeping undo history and picking the mirrored layer), so every tool, hit test and undo works unchanged inside frames; save, autosave, export and the Page panel use `E.root`. `V.toPage()`, `V.fit()` and `V.actual()` leave the frames level by level; `V.deep` (storage key `infiniteZoom`, on) allows it, off = the old 1000× limit; `V.totalZoom()` and the zoom label (`App.zoomText`, e.g. "4.3×10¹³ %").
  - Around the frame being edited: `lib/deep.js` (`BDeep.draw(ctx, chain, cam, opts)`) draws the parent and grandparent levels (`PRECISE` = 2) as shapes from 64-bit device coordinates: each level's point goes through `(x − ox) × 4096` steps outermost first (exact for points near the screen), cubic Béziers are split only where their control box meets the screen (elsewhere their chord, which cannot cross the screen), polygons are clipped to the screen (Sutherland–Hodgman), strokes become quads plus round joins near the screen (huge dots only as the arc facing the screen), pictures (mosaic, smooth) are the colour under the middle within their edges, text is left out. Frames beside the one on the way in are drawn exactly too (`(f − via) × 4096 + r`). Levels further out than `PRECISE` show the colour under the middle of the screen (`BDeep.colorAt`, topmost item first, page background): their stored coordinates do not go finer. Frames beside the edited one at its own level, and the frame itself with its frames, use `BGSI.render`.
  - Widths on the screen: `E.sizeOnScreen` (storage key `sizeOnScreen`, off; tool bar and Style "On the screen"): `BGTools.pageWidth(w)` = w / zoom for new strokes, pencil lines and brush outlines, so a width means screen pixels at the zoom it is drawn at. Pencil and brush smoothing is in screen pixels at every zoom (it used to have a 0.2-unit floor).
  - Pictures brought in while inside a frame are fitted into what the screen shows (`framePlace` in `js/io.js`). Export **PNG of what you see** (`view`) saves `V.contentPixels()`. Rulers, symmetry and bones of the page are not used inside frames (frames have only drawing layers unless the user adds others there).
  - Format version 5: `fr: [{ ox, oy, d }]` with `d` a whole encoded document (recursion); `minReader` 5 only when a frame holds a drawing. BleedingGallery, BloodMedia and BloodReEncoder carry the same `lib/bgsi.js` and draw frames as the fine detail they are.
- **Smooth pictures (1.2):** `lib/smooth.js` (`BSmooth`, shared with BleedingGallery, BloodMedia and BloodReEncoder). A picture becomes a right-triangulated irregular network (RTIN) on a grid of 2^k+1 points (`k = gridK(w, h)`, a one-pixel ring around the picture; grid point (gx, gy) is pixel (gx−1, gy−1), centre at (gx−0.5, gy−0.5)) whose corners carry the pixels' colours, linearly blended inside each triangle. Errors are computed level by level from the smallest triangles (middle of each long side against the mean of its ends, max over channels, propagated from the four children, as Martini does: crack-free; with a tolerance a pixel can end up about twice as far off as `tol`); a point splits when `err > tol`. Leaf halves of pixel squares take the diagonal between the closer-coloured corners (data-dependent triangulation; no pixel centre changes). Item `{ type: 'smooth', w, h, sm: { v: 1, w, h, k, tol, alpha, nv, bits, res, corners } }`: `bits` one split bit per point in the depth-first order (first child (c, a, m) before (b, c, m)), points decided once from either side, triangles outside the ring never split; `res` new corner colours as differences (mod 256) from the floor-mean of the split side, planes G, R−G, B−G (A). In memory, never stored: the grid `rt = { ring: RGBA (w+2)×(h+2) (every grid point; between corners filled exactly as the mesh shows them), split: bitset, far: Map }`, cached in a WeakMap by `sm.bits` (shared by every copy and undo snapshot). API: `encode(rgba, w, h, { tol, progress })`, `decode(sm)`, `render(sm, rt, z, ox, oy, W, H, out8)` → a job (`step(until)`), `pixels`, `small` (box average), `triangles(sm, rt, fn)`, `count`. Detail presets `tol` 0 (Exact, identical at 1:1), 2, 4 (Fine, about 45 dB on photos), 8, 16.
  - In `lib/bgsi.js`: `drawSmoothItem` shares the big-picture machinery (`st.kind === 'smooth'`: 1:1 pixels and half-size levels straight from `ring`, no loop index, 512 px tiles rendered by `BSmooth.render` in slices, `drawSmall` by box average, exports above 1:1 rendered at once in pieces of ≤ 2048 device px); `BGSI.smoothFrom(doc, res, scale, name)`, `attachSmooth(sm, rt)` (grids from the converter or the worker), `smoothGrid(sm)`, `smoothColorAt(sm, x, y)`. Format version 4 (`v.sm` list, `minReader` 4 only with smooth pictures); the worker makes the grids of opened files (`o.grids`). SVG: an `<image>` of the 1:1 picture.
  - Converter: `js/convert-core.js` with `opts.mode 'smooth'` (and `tol`) returns `{ width, height, smooth: true, sm, rt, stats: { corners, tol, exact } }`. UI: Convert picture (Shapes: Smooth / flat linked pixels / flat squares; Detail), camera looks `smoothExact`, `smoothFine`, `smoothMedium` (no flat preview for them), screenshot Shapes. PDF: smooth pictures as ShadingType 4 meshes (16-bit coordinates in 1/8 px, `v = (x + 0.5) * 8`, flags 1/2 when a triangle shares a side with the one before) up to 3 million triangles, else (and with transparency) an image with an SMask.
- **What it does:** a vector image editor. Tools: select/transform, edit points, pen, pencil, pressure brush, rectangle, ellipse, polygon, star, line, text, colour picker, hand, zoom, plus rulers, symmetry axes and bones. Layers of four kinds (drawing, rulers = `guides`, symmetry, skeleton) and layer groups. Real-world units with side rulers (spacing set by the user, guides dragged out of them), grid. Drawing rulers that strokes follow (perspective with 1-3 vanishing points and pointer-to-vanishing-point lines, straight, curved with eased bending, ellipse, formula via the BloodCalc engine). Symmetry: mirror, radial, bending axes with joints, perspective convergence points and splits, applied live to a drawing layer (`layer.sym`) and baked on export. Skeleton posing with rigid or two-bone weighted binding. Shape keys (Blender-style channels). Pictures, screenshots and camera photos become mosaics (identical to the original at 1:1). Export SVG (optional sharp edges), PDF (own writer), PNG (exact at scale 1), JPEG, WebP. Autosave with recovery; open-with for `.bgsi`, `.svg` and pictures; copy/paste SVG between programs; phone layout with tools at the bottom and panels in a sheet; touch drawing and pinch zoom.
- **Exactness:** every source pixel's centre lies inside a shape of exactly its colour (the converter checks every pixel with `BGeom.scanFill`, the same pixel-centre sampler the renderer uses, and drops smoothing if it would move an edge over a centre). Converted pictures (`mosaic` items) are drawn from their own pixels (each pixel takes the shape over its centre) when the view is 1:1 on the pixel grid (`BGSI.pixelAligned`) or zoomed out, and as vectors when zoomed in (see *Big pictures*). PNGs are decoded with `BFDoc.decodePng` (exact stored values, no colour management). `BGSI.toSVG(doc, { crisp: true })` adds `shape-rendering="crispEdges"`, which browsers also draw exactly at 100%.
- **Files:**
  - `lib/fflate.js` (MIT), `lib/lzma.js` (LZMA-JS, MIT): compression; their notices are in `THIRD_PARTY.md`. `lib/calc.js`: the BloodCalc formula engine (formula rulers).
  - `lib/bfdoc.js`: document container (§5b): PNG chunks, BFON packing, versions (per-document `minReader`), previews, palette PNG encoder, exact PNG decoder.
  - `lib/geom.js`: matrices, Bézier maths, SVG path parsing, curve fitting (Schneider), simplification, `scanFill` (pixel-centre polygon fill, allocation-free).
  - `lib/symmetry.js` (`BGSym`): axes (`mirror`, `radial`, `skeleton` with joints, spine, convergence points, splits), point/polyline/path mapping, handles, joints and branches.
  - `lib/bgsi.js`: the document model, format v2 (v1 columnar item records, palette as RGBA deltas, coordinates on the coarsest exact 1/Q px grid, symmetric handles stored once; v2 adds `mosaic` items), renderer (shape keys by channel, skeleton skinning, live symmetry with cached mapped outlines, converted shapes get an underlay so anti-aliasing leaves no gaps, exact 1:1 path with a raster cache invalidated by `BGSI.touch(doc)`), `BGSI.rasterize`, `BGSI.bakeSymmetry` / `symmetryItems`, SVG import/export, `BGSI.mosaicFrom` / `explodeMosaic`.
  - `js/convert-core.js`: the converter (also a web worker). Similarity graph of same-coloured neighbours (8-connected), crossing diagonals resolved by curve length, sparseness and islands (Kopf & Lischinski 2011), cells reshaped on a 1/8 px grid, boundary edges in typed arrays chained into loops (radix-sorted), optional median-cut colour reduction, speck merging and edge smoothing (≤ ½ px, snapped to 1/256 px). Output is packed (`colors`, `shapeLoops`, `loopPts`, `pts`) in Morton colour order; `BGConvert.shapes(result)` lists shapes.
  - `js/units.js` (`BGUnits`: parsing, formatting, side-ruler ticks, page presets), `js/rulers.js` (`BGRulers`: ruler kinds, handles, snapping).
  - `js/editor.js` (`BGEditor`): the open document, transactions (`begin`/`touch`/`commit`, undo keeps object identity, typed arrays shared), layers, selection, item operations, clipboard, shape-key editing (`keyNodes`/`setKeyNodes`), binding.
  - `js/view.js` (`BGView`): camera, cached document drawing (overlays redraw alone), guides, rulers, axes, bones, side rulers, snapping, hit testing, pointer/touch/pinch handling.
  - `js/tools.js` (`BGTools`), `js/panels.js` (`BGPanels`), `js/io.js` (`BGIO`: new/open/save, export, PDF writer, picture/screenshot/camera conversion, screen recording, autosave), `js/app.js` (tool bar, menu, shortcuts).
- **Mosaic items:** `{ type: 'mosaic', seam: true, w, h, m: { colors: Uint32Array, shapeLoops, loopPts: Uint32Array, pts: Float32Array } }` hold a whole converted picture, so millions of colours stay small (no node objects). "Break apart" (`BGSI.explodeMosaic`) makes one path per colour. A shape is one exact colour and can have loops all over the picture.
- **Big pictures (1.1.0, in `lib/bgsi.js`):** per mosaic, cached in memory by `m.colors` (never changed in place, so edits elsewhere, moves and undo keep the caches): its 1:1 pixels in 1024 px tiles with half-size levels down to 256 px (made a slice at a time between frames, shown top to bottom while made; `BGSI.seedPixels(m, img)` hands them over after an exact conversion), a loop index (32 px cells → loop ids; a tile only draws the loops over it, which fills exactly the same inside the tile), and 512 px vector tiles at power-of-two zooms (crowded tiles are filled in script at twice their size and halved, others with the canvas over the pixels as underlay; at most 80 tiles, 40 on small-memory phones). Every tile place is drawn once (its tile, else the half/double-zoom tiles, else enlarged pixels), so opacity and see-through pictures stay right. Views pass `rc.onRefine` to `BGSI.render` and are called back (once per frame) as sharper parts arrive; without it (exports, previews) everything is made at once, small drawings sample the shapes straight at about twice the size needed (`drawSmall`). `BGSI.settled()`, `BGSI.forget(doc)`; pictures not drawn for 30 s after a newer one give back their unfinished work. Mosaics under 3000 shapes are simply drawn.
- **Worker (`lib/bgsi-worker.js`):** `BGSI.loadAsync(bytes)` (unpacks in the worker, falls back to the page), `BGSI.saveAsync(doc, opts)` (mosaics are put in their file form on the page in 8 ms slices, then sent to the worker without copying; it packs and compresses; `codec: 'deflate'` for autosave), `BGSI.thumbAsync(bytes, size)` (a small picture made in the worker with OffscreenCanvas; rejects with `e.fallback` where workers cannot draw). The worker URL comes from `document.currentScript`; lzma.js's own worker handler is replaced.
- **Format version 3:** mosaics `{ f: 3, q, col, nl, np, xy, xy2, d }`: shapes in reading order of their first point (two counting sorts), colours as four planes of channel deltas, `np` 0 = a 1 px square (corner, right, down, left), `xy` first point per shape (pairs), `xy2` further loops from the loop before, `d` other points from the point before. About a third smaller than version 2 for photos and faster to read; `minReader` 3 only with mosaics; version 2 files are read as they were. Deflate level 6 above 1 MB of payload (9 below), LZMA only up to 1 MB on the page or 4 MB in the worker.
- **Files it owns:** `.bgsi` (`image/x-bgsi`, preview `png`). Opens PNG/JPEG/GIF/WebP/BMP/SVG as an editor. On phones it saves `name.bgsi.png` (setting `pngNames`, on); `IO.baseName` strips both; a `.bgsi.png` or a `.png` that sniffs as a drawing is saved back to itself. Files damaged by app 1.2.1 on Android are written back repaired when writable (`BF.open(...).repaired`).
- **Units:** documents are in px at 96 px per inch, so every unit converts exactly; zoom % is relative to device pixels (100% = 1:1, 350000% is the maximum on a 3.5× phone screen). Side-ruler labels start 3 px past their mark (a minus sign used to sit on the mark of the vertical ruler and vanish) and use U+2212; `BGUnits.decimalsOf(step)` and `BGUnits.decimalsAt(unit, scale)` give label and pointer-position precision.
- **Settings:** `pngNames` (toggle, true).
- **Tests:** smooth pictures (Node: exact round trips, 1:1 identical, quality per detail level, 8× zoom without pixel squares, a 12 MP photo encoded in about 2 s and decoded in 1-1.5 s; Chromium: convert, 1:1, 8× zoom, save/reopen, PNG/SVG/PDF exports checked with Poppler, camera look), converter and libraries (Node), the editor driven with real mouse, keyboard and touch input in Chromium (shapes, transform, undo, pen, pencil following a perspective ruler, Alt for free drawing, mirror symmetry, bones and posing, shape keys, text, save/reopen, all exports, phone layout, pinch zoom), converted pictures identical at 1:1 inside the editor (including a full-HD screen with 1.05 million colours), and in the app on Linux: install, file registration, open-with routing, conversion in the worker, save/reopen, and screenshots identical to the screen.
- **Changelog:** 0.9.1: identical conversions, screenshots and camera. 1.0.0: the full editor. 1.0.1: licence notices for the bundled libraries (`THIRD_PARTY.md`). 1.0.2: side rulers show negative numbers correctly and positions as precisely as the zoom allows, `name.bgsi.png` on phones, repair of files damaged on Android. 1.1.0: big pictures stay smooth (tiled pixels, vector tiles, slices, caches kept through edits), format 3 (about a third smaller), open/save/autosave in a worker. 1.2.0: smooth pictures (blended triangles, no pixels when zoomed in) from pictures, the camera and screenshots, format 4, PDF triangle meshes; the view no longer shows the previous drawing for a moment when another opens at the same zoom. 1.3.0: infinite zoom (zoom frames, format 5, exact drawing of the levels around), widths on the screen, PNG of what you see, pencil smoothing in screen pixels at every zoom.

### BleedingGallery (`bleedinggallery`)

- **Version:** 1.5.0 · **Needs app:** 1.2.0 (1.2.1 for remembered folders, system decoding and handing over files that come from folders, and media straight from folders on Linux; 1.2.2 for music, All files access and folders on Android; 1.2.3 for the phone's storage, memory cards, USB drives, Android/media, camera and recordings places) · **Permissions:** `files`, `media` · **Branch:** `bleedinggallery`
- **What it does:** the gallery and the default viewer (`opens.role: "viewer"`) for pictures, videos, music, 3D models and BloodFlow drawings/models. Sources: Android photo library (`media.query`), the standard folders (`files.knownFolders`: pictures, videos, music, desktop, downloads, documents, camera, recordings are scanned at start; drive places, `storage`, `volume:<id>` and `appmedia` (app 1.2.3, Android), are listed with the `i-drive` icon and scanned when chosen, `lazy: true`), folders the user adds (remembered with `files.remember`), and opened files (`files.onOpen`, `files.pick`). One virtual grid (only visible rows exist in the DOM) grouped by month, filters (photo/video/audio/model/drawing), search, sort, tile size.
- **Viewer:** pictures (zoom/pan/pinch/swipe, 1:1 in device pixels, turn, EXIF details), `.bgsi` drawings and 2D `.bgmm` models as vectors through `BGSI.render` (layers, shape keys, exact at 1:1; opened with `BGSI.loadAsync`, drawn once per frame with `onRefine`, `BGSI.forget` when leaving), videos (speed, repeat, volume up to 500 %, save frame, **Player**, **Sound** from another file, see below), music (waveform from `decodeAudioData`; formats the web view cannot play go to `decodedPlayer`: FFmpeg with its own play/seek controls driven by `AudioTrack.clock()`), 3D (three.js: orbit, grid, wireframe, animations, morph targets, convert), slideshow, keys, **Open in…** (the pen button: `files.handlers(doc)` without the gallery itself, then `files.openWith(doc, { module })`; folder items become documents through `files.folder.open`). BloodFlow opens files here first (see `files.openWith`), so this menu is how they reach editors.
- **Phones (Android):** the library source asks `media.query` for image, video and audio, plus `extensions` (bgsi, bgmm, bmproj and the 3D formats it reads) that Android shows with All files access; `GA.checkAccess` (`media.access`) puts a notice above the grid with one button: Allow (permissions), Allow all (partial access), Allow All files access (dismissible, storage key `noAllFiles`), or Try again after an error; after two refusals it opens the app's settings page. Library thumbnails come from `media.thumbnail` for photos, videos, music and `.png` names; drawings, models and projects are drawn like folder files.
- **Damaged and renamed files:** `checkDamage` reads 2 bytes of each shown file; a text list of numbers gets a "Repair the file" bar (`V.repair`: `BFDoc.unlist`, then `files.saveTo` when writable, else `files.saveAs`). `GA.ext` reads `name.bgsi.png` as `bgsi`; `.png` files are sniffed (`pngView`) and shown as drawings, models or projects when they are BloodFlow documents. `.bmproj` files are type `project` (videos filter, film badge) with their picture and an "Open in BloodMedia" button.
- **Duplicates:** the same file found in two sources (name and size) is shown once.
- **A video's sound from another file (1.3):** `soundPanel(it, v, panel)` in `js/viewer.js`: a select `#v-sound` with "Sound of the video", the audio items of the same source and folder (`soundsNear`: same `dirOf` = path's folder or `it.folder`; same stem first, then names where one starts with the other followed by `. _ - (` or a space, then the rest; ≤ 40), files chosen with `files.pick` (kept with `files.remember`) and "Choose a file…". Offset slider `#v-sound-offset` (−10…10 s, step 0.05, + = sound earlier) with ±0.05 s buttons, volume `#v-sound-volume`; the video's own volume control sets the chosen sound's volume and the video stays muted. Storage key `sounds`: `{ "<source id>|<path or folder+name>": { name, path, offset, volume } }` (≤ 300), restored when the video opens. `V.soundTrack` is the playing track (tests).
  - `js/audiotrack.js` (`AudioTrack.attach(video, { url, fetchUrl, name, size }, { offset, volume, onState, decode, noDrift })` → `{ ready, info, setOffset, setVolume, heard, stop, debug }`): formats the web view plays (`NATIVE`: mp3, m4a, aac, ogg, opus, wav, flac, weba, caf when `canPlayType`) go through a hidden `<audio>` kept in step (jumps over 0.12 s, else ±3 % rate); the rest (or when that fails) through Web Audio: pieces of 0.8 s decoded by the worker, scheduled 1.6 s ahead against the video's clock (`anchor { m, c, rate, lat }`, the first sound 0.12 s ahead, `lat` from `getOutputTimestamp` else `outputLatency + baseLatency`), restarted on play/seeked/ratechange/drift > 0.09 s, stopped on pause/seeking/waiting. When sound may not start yet, it starts at the next tap. `AudioTrack.clock()` stands in for a `<video>` when a sound plays alone (its time is the heard time).
  - `js/audio-worker.js`: `lib/ffaudio.js` (FFmpeg 7.1 audio-only, LGPL-2.1+, single-file WebAssembly, 2.7 MB; build in `wasm/build.sh`, wrapper `wasm/ffa_wasm.c`): `open` reads the file by synchronous HTTP `Range` requests of 512 KB (8 kept; BloodFlow's `stream`/`url` addresses answer 206 with CORS), else fetches it whole into a Blob (`FileReaderSync`; the page fetches it and hands it over when the worker cannot); `read { from, seconds }` → stereo float samples at the device rate, exact to the sample (seeks to `from − 0.3` when not sequential; what FFmpeg decodes past a piece is kept for the next one, so pieces join without gaps). Demuxers ac3, eac3, dts, dtshd, truehd, mlp, aac, mp3, flac, ogg, matroska, mov, wav, w64, caf, aiff, amr, wv, ape, tta.
  - The folder scan also asks for `ec3`, `thd` and `mlp` (not audio by name in the app); the Android library adds them to `extensions`.
- **Options panel:** `showPanel()` shows `#v-panel` when it has content; the top-bar button `#v-panel-btn` (key P) toggles it; on screens ≤ 700 px it starts hidden (`V.panelOpen`, reset when the viewer closes); on screens ≤ 760 px `#v-panel` and `#v-info` open as a sheet under the picture (`.v-body` becomes a column, at most 45 % of the height), so a video stays whole above them.
- **Own video player (1.4):** `videoView` plays with the system's `<video>` first; on an error (except while `v.__reloading`), or when a video file has no picture (`videoWidth` 0), it switches to `ownVideoView(it, why)`. **Player** in the options (`#v-player`: the system's / BloodFlow's own) chooses per video (`V.ownPlayer[id]`, kept while the gallery is open); `V.player` is the playing own player (tests). A "No sound?" hint (`.v-nosound`) appears when the system plays a video without decoding any sound (`webkitAudioDecodedByteCount` 0 after 2.2 s).
  - `js/videoplayer.js` (`VideoPlayer.open(container, { url, fetchUrl, name, size }, { onState, autoplay })` → `{ ready (stream info), media, stats, info, snapshot() → canvas, destroy() }`): WebGL drawing of `VideoFrame`s or I420 pictures (BT.601/709 limited range, the stream's rotation and pixel aspect), sound through Web Audio as the master clock (scheduled with the output latency), its own bar (play, seek, time, volume, full screen). `player.media` imitates a `<video>` (`currentTime`, `duration`, `paused`, `play()`, `pause()`, `playbackRate`, `volume` 0–5, `muted`, `loop`, events `play`, `pause`, `seeking`, `seeked`, `timeupdate`, `ratechange`, `volumechange`, `ended`), so speed, repeat, save frame and "sound from another file" work with it.
  - `js/video-worker.js`: `lib/ffvideo.js` (FFmpeg 7.1, LGPL-2.1+, video and sound demuxers and decoders, libswscale, libswresample; 9.4 MB single-file WebAssembly loaded on first use; wrapper `wasm/ffv_wasm.c`, build `wasm/build-video.sh` lists every demuxer, parser and decoder: MP4/MOV, Matroska, AVI, FLV, MPEG-TS/PS, ASF, Ogg, MXF, GXF, DV, RealMedia, NUT, IVF, Y4M, WTV, Bink, Smacker, raw H.264/HEVC/VC-1/MPEG and the sound formats; H.264, HEVC, VP5–9, MPEG-1/2/4, WMV/VC-1, H.261/H.263, ProRes, DNxHD, DV, RealVideo, Indeo, Cinepak, Sorenson, HuffYUV, FFV1, Ut Video, MagicYUV, JPEG 2000, MJPEG, Theora, Bink and the sound decoders of the sound decoder plus RealAudio, Cook, ATRAC3/3+, DSD, WMA Lossless/Voice, QDM2, GSM) reads the file by synchronous HTTP `Range` requests (else as a Blob). The pictures go to the web view's `VideoDecoder` (WebCodecs) when `isConfigSupported` accepts the stream (codec strings from avcC/hvcC/av1C/vpcC: `avc1.*`, `hvc1.*`, `vp09.*`, `av01.*`, `vp8`; `info.decoder` "hardware"), else FFmpeg decodes them to I420 ("software"). Messages: `open` → `opened { info }`, `start { vs, as, rate, at }`, `more { consumed, frames, soundUntil }` (flow control: at most `frames` pictures waiting), `seek { t, gen }`, `close`; out: `frame { t, dur, frame | i420 }`, `sound { t, pcm }`, `end`, `error`. A decoder starts at a key frame (the container's flag, or an H.264 IDR / HEVC IRAP NAL found in the packet, for MPEG-TS). `ffv_seek` to the very start of MPEG-TS/PS (formats with `AVFMT_TS_DISCONT`) seeks by bytes to where the data starts; every other format seeks by time (a byte seek breaks Matroska and AVI times). Times count from the file's start time. Sound pieces without a time, or whose time goes back more than 50 ms or repeats (RealAudio 1.0 gives every piece time 0), continue from the piece before; pictures without a time (raw streams) follow the one before by their length or the frame rate. Raw streams (`AVFMT_NOTIMESTAMPS`), and any file whose seek by time fails, go back to the start by bytes. `ffv_duration` falls back to size × 8 / bit rate when the file states no length; the player takes the real length when the worker reaches the end (`durationchange`).
  - Thumbnails (1.4.1): `VideoPlayer.thumbnail({ url, size }, at)` → `{ canvas, duration, width, height }` decodes one picture with FFmpeg (`soft`, a tenth of the way in, at most 2 s) in one shared worker (closed after 30 s idle) and draws it with one WebGL canvas (rotation and pixel aspect applied); `Thumbs.videoFrame` uses it when the system's `<video>` cannot show the file.
  - Sound only files the web view and `lib/ffaudio.js` cannot read (RealAudio 1.0, DSD …) play in `ownSoundPlayer` (the own player in a 3 rem bar, `.v-sound-own`), after `decodedPlayer` failed and removed its bar.
  - `EXTRA_MEDIA` (`ec3`, `thd`, `mlp`, `weba`, `ra`, `w64`, `dsf`, `xwma`, `nut`, `bik`, `smk`, `wtv`, `gxf`) is asked for by extension in folder scans and the Android library, for apps before 1.2.4 that do not know them as video or sound.
- **Tracks, subtitles, chapters, lyrics (1.5):** the video's options get a **Tracks** section (`#v-tracks`, filled by `tracksPanel(it, ctl)` in `js/viewer.js` with `Tracks.panel(box, ctl)` from `js/tracks.js`): **Sound track** (`#v-soundtrack`), **Picture** (`#v-videotrack`, own player only, when a file has several), **Subtitles** (`#v-subs`: Off, every subtitle stream labelled by `Tracks.label` (language through `Intl.DisplayNames`, ISO 639-2 codes mapped, title, forced / for the hard of hearing / lyrics / commentary, codec), subtitle files next to the video (`subtitlesNear`: `.srt .ass .ssa .vtt .lrc` of the same folder whose name is the video's, optionally with `.forced`, `.sdh`, a language …; read with `decodeText`: UTF-8/UTF-16 BOMs, else Windows-1252) and **Open a subtitle file…** (`files.pick`)), **Size** (`#v-subs-size`, 0.75–2), **Chapters** (`#v-chapters`, the playing one marked, a tap seeks), and the file's tags (`.v-tags`). First choice: what was chosen before (storage key `subtitles`: `{ "<source id>|<path>": { subs: 'off' | 'stream:<i>' | 'file:<name>', scale, sound } }`, ≤ 300), else lyrics (files without pictures), forced subtitles in the sound's language, default ones, a file with the video's own name, off.
  - `wasm/ffv_wasm.c` (rebuilt `lib/ffvideo.js`, same FFmpeg 7.1 source, plus the decoders pgssub, dvdsub, dvbsub, xsub): `ffv_stream` gives 18 values (kind 0 video, 1 sound, 2 other, 3 subtitles, 4 attachment; [17] every `AV_DISPOSITION_*` bit); `ffv_tag(i, k, which)` (stream i, -1 the file, -2-c chapter c: key or value of tag k); `ffv_chapters()`, `ffv_chapter(k, o)`; `ffv_subtitles(on)` keeps subtitle streams; `ffv_next` returns 4 (a text subtitle packet as it is: SRT text, Matroska ASS event `ReadOrder,Layer,Style,…`, WebVTT, MP4 text with its 2-byte length) and 5 (a picture subtitle decoded to RGBA, `ffv_sub_meta`: stream, x, y, w, h, screen w, h; 0 × 0 clears the one before, Blu-ray ones have no end); `ffv_reader(clock)` + `ffv_pause_at(t)`: subtitles only, paced by the packets of one stream (not decoded), 6 when it reaches the time.
  - `js/video-worker.js`: `info.streams[i]` with `kind`, `flags`, `tags`, `language`, `title` (else a non-generic `handler_name`), `header` (ASS/SSA styles), `picture`, attachments' `filename`/`mimetype`/`size`; `info.tags`, `info.chapters` (`{ start, end, title }`), `info.bmmf`. New messages: `start { …, subs }`, `reader { clock, at, until, gen }`, `readto { until }`, `attachment { index }` → `attachment { data }`; out `sub { stream, t, dur, text }`, `subpic { stream, t, dur, x, y, w, h, sw, sh, rgba }`.
  - `js/subtitles.js` (`Subtitles`): `parseFile` (SRT, WebVTT, ASS/SSA with their `Format:` order, LRC lyrics with `[offset:]`), `track` (cues as they come, deduplicated, cues without an end last until the next one), `overlay(box, { rect })` (`.subs-layer` over the picture's own rectangle: text with `<i> <b> <u> <font color>` and `{\anN}`; ASS with styles scaled from PlayResX/Y, colours and alpha, outline/shadow as text-shadow or a box (BorderStyle 3), `\pos \move \an \a \fad \frz \fs \fn \c \1c \3c \4c \alpha \1a \3a \4a \b \i \u \s \bord \shad \be \blur \fscx \fscy \fsp \r \q`, vector drawings left out, lines without a place stacked per alignment and margins; pictures as canvases scaled from their screen size), `loadFont(bytes, name)` (family names from the font's `name` table, also collections; `FontFace` under each), `plainText`.
  - `js/tracks.js` (`Tracks`): `reader({ url, size })` for the system's `<video>`: a worker reads the subtitles a little ahead (`follow(t)` every 0.5 s keeps 40 s ahead, `seek(t)` from 1 s before, `readAll()` for music), `loadFonts(info, attachment)` (attachments that are fonts, before ASS is shown), `panel`, `label`, `language`. With the system's player another sound track switches to the own player at the same time (`ownVideoView(it, why, sound, at)`), unless the web view has `audioTracks`.
  - Music: `soundTracks(it, box)` reads the file's tags (title, artist under the title), its subtitle tracks as **words** (`lyricsList`: the line being sung marked and scrolled to, a tap seeks; also an .lrc/.srt/.vtt picked under Words) and chapters; a sound-only file in the own player (a song .bmmf) gets the same as a music card (`musicCard`, `.v-audio-own`).
  - **Blood Media Multi Files (.bmmf):** `lib/ebml.js` and `lib/bmmf.js` (copies of BloodExtractor's); `video-worker.js` sniffs the first 8 bytes and reads the Matroska view of the file (`bmmfSource`: the cluster tables in 64 KB range pieces, then 1 MB pieces while it plays); LZMA-JS takes over a worker's `onmessage` when loaded with `importScripts`, so the worker puts its own back. `GA.kindOf` makes `.bmmf` a video, `videoView` sends it straight to the own player, `EXTRA_MEDIA` asks folder scans and the library for it, `opens` has `bmmf` and `application/x-bmmf`.
  - Folder scans also ask for `srt ass ssa vtt lrc` (`GA.SUBTITLE_EXT`); those files go to `src.subtitles`, not the grid.
- **Volume up to 500 % (1.4):** `js/volume.js` (`VolumeBoost.forElement(el, onRefused)` → `{ level, set(v 0..5) → Promise<bool>, onchange }`; `VolumeBoost.row(title, level, set)` → `{ el, show, input }`, a 0–500 % slider with a warning above 200 % and the `.loud` class). Up to 100 % the element's own volume; above, `createMediaElementSource` → gain → limiter (DynamicsCompressor) → speakers, which needs the file read with CORS: the element reads it again with `crossOrigin="anonymous"` (BloodFlow's file addresses send `Access-Control-Allow-Origin: *`), and stays at 100 % when that fails. Used by videos, music (`.v-audio-vol`), `decodedPlayer` and a video's separate sound (`ElementTrack.setVolume`, `#v-sound-volume` in percent).
- **Arrows and bar:** after 2.5 s without pointer movement the viewer gets the class `idle` (`idleWatch`), which fades out the next/previous arrows and the own player's bar; any movement, touch or key brings them back.

- **Files:**
  - `js/gallery.js` (`Gallery`): sources, scanning (`folder.scan` kinds image/video/audio/model; `.mtl` and 3D formats it cannot read are hidden by `GA.showable`), kinds (`GA.kindOf`: extension first, then the document's `kind`), filters, the grid, places sidebar, `GA.mediaUrl(it)` (`stream || url`) and `GA.mediaFallback(it)` (Blob URL for app 1.2.0 on Linux, at most 2 kept, ≤ 1.5 GB).
  - `js/thumbs.js` (`Thumbs`): thumbnails kept as module files `thumbs/<hash of id+size+time>.webp|png` (written as bytes), queues (3 pictures, 1 video, 1 model at a time, started after the tile is on the page), library thumbnails from `media.thumbnail`, small web pictures shown as they are, drawings drawn small in the worker (`BGSI.thumbAsync`, else `BGSI.loadAsync` + `BGSI.render`), models rendered offscreen, a video frame at min(2 s, 10 %), sound lengths one at a time. `Thumbs.picture(it)`: web formats → own decoders → the system (`media.decodeImage`).
  - `js/decoders.js` (`Decoders`): TIFF (UTIF; JPEG-compressed TIFF strips/tiles become whole JPEGs with the shared tables, decoded by the web view), TGA, EXR and HDR (tone-mapped), PSD composite, QOI, PCX, PNM/PAM/PFM → RGBA. Shared with BloodReEncoder.
  - `js/model3d.js` (`Model3D`): loaders by extension, `.blend` through `lib/blend.js`, `.bgmm` through `lib/bgmm.js` (2D models are rejected with `e.model2d` for the vector view), `Viewer` (fit to the bounding sphere), `thumbnail`, `exportAs(object, fmt, animations)` to glb/gltf/obj/stl/ply/usdz.
  - `js/viewer.js` (`Viewer`), `js/exif.js` (`Exif.read`), `js/app.js` (start; `window.__gallery` for tests).
  - `lib/three-bundle.js`: three.js r187 with the loaders/exporters listed in its header, built with esbuild as one global `THREE` (IIFE). Left out on purpose: DRACOLoader and KTX2 (Apache-2.0 decoders), VRMLLoader (chevrotain, Apache-2.0), TIFFLoader, and UTIF's JPEG decoder (from pdf.js, Apache-2.0): JPEG-compressed TIFFs are read through the web view's JPEG decoder. Notices: `THIRD_PARTY.md`.
  - `lib/bgsi.js`, `lib/bfdoc.js`, `lib/geom.js`, `lib/symmetry.js`, `lib/fflate.js`, `lib/lzma.js`: copies of BloodGraphics' libraries; `lib/blend.js` (Blender reader: DNA, legacy and Blender 5 headers, gzip/zstd, meshes with materials and object transforms) and `lib/bgmm.js` (`.bgmm` codec) are shared with BloodMedia.
- **Widgets:** none.
- **Settings:** `slideshow` (number, 4): seconds per picture.
- **Storage keys:** `tileSize`: grid picture size in px; `noAllFiles`: the All files notice was dismissed; `sounds`: the sound chosen for each video; `subtitles` (1.5): the subtitles, their size and the sound track chosen for each video.
- **Platform notes:** Linux media needs app 1.2.1 (`doc.stream`) and GStreamer codecs (gstreamer1.0-libav for H.264/AAC). AVIF falls back to the system decoder where the web view lacks it. Phones: places in a drawer, two-row top bar, swipe between files.
- **Tests:** *1.5, Chromium:* a VP9/Opus MKV with two sound tracks, SRT, forced ASS (an attached font), Blu-ray picture subtitles made by hand (`.sup`), chapters: the system's player lists every track, shows SRT, ASS and the pictures at their places and times (cleared at 2 s), jumps by chapter; choosing the second sound track opens the own player at the same time with that sound and ASS; MP4 text subtitles beside the system's player; a .bmmf video (sound tracks, SRT, tags) and a song .bmmf (music card, words); an MKA with lyrics (title, artist, the line at 1.3 s); an MP3 with an .lrc picked under Words; phone width; grid pictures of .bmmf files; no page errors. The wrapper in Node: streams, tags, chapters, text and picture subtitles of an MKV, the reader pausing at the time asked. Chromium, sound (26 checks): a silent WebM with AC-3/DTS/MP3/TrueHD files next to it; beeps measured with an AudioWorklet land within the codec's own delay (AC-3 5.3 ms, DTS 10.7 ms) after starting, seeking, an offset and 1.5× speed; no dropouts in a steady tone; pause, volume, remembered choice, Choose a file…, an AC-3 file alone, HTTP ranges, phone panel. In the app (WebKitGTK): the scan finds the sound files, AC-3/DTS open in the FFmpeg worker by ranges from the stream address, heard time within 5 ms of the video. Chromium: 40 files of every kind opened and shown (thumbnails, all viewers, EXIF), interactions (filters, search, sort, 1:1, wheel zoom, turn, keys, drag, slideshow, 3D convert keeping animation and shape keys, phone drawer and swipe). In the app on Linux (WebKitGTK, tauri-driver): install, file registration, scanning the standard folders, thumbnails cached and reused after a restart, every viewer (56 checks), EXIF through the app, Edit → BloodGraphics, opening a model with BloodFlow, remembered folders.
- **Changelog:** 1.0.0: first release. 1.0.1: edit videos, sound and 3D models too. 1.1.0: Open in…, phone library with music, All files access and access notices, repair of files damaged on Android, `.bgsi.png` and sniffed PNG documents, `.bmproj` previews, duplicates shown once. 1.2.0: big converted pictures open in a worker and zoom smoothly (tiles), thumbnails of drawings made in the worker, `.bgsi` format 3. 1.3.0: a video's sound from another file, AC-3/E-AC-3/DTS/TrueHD and other sound decoded by FFmpeg, phone storage places (app 1.2.3), JPEG-compressed TIFF in the module, options panel button. 1.3.1: the Android library opens (entries are documents, not `{ doc }`; `taken` in seconds); JPEG XL and JPEG XR decoded in `js/codec-worker.js` (`lib/jxld.js`: libjxl's decoder alone, 1.3 MB, `wasm/jxld_wasm.c` + `build-jxld.sh`; `lib/jxr.js`), used by `Decoders` for jxl/jxr/wdp/hdp when the web view cannot show them. 1.3.2: smooth pictures in drawings (`lib/smooth.js`). 1.4.0: own video player (FFmpeg with WebCodecs), volume up to 500 %. 1.4.1: many more video formats, grid pictures for them. 1.4.2: drawings with zoom frames (BloodGraphics 1.3). 1.5.0: every sound and picture track, subtitles (in the file, next to it or chosen; ASS with styles and fonts; Blu-ray/DVD/DVB pictures), chapters, tags, music with its words, Blood Media Multi Files (.bmmf).

### BloodMedia (`bloodmedia`)

- **Version:** 1.1.0 · **Needs app:** 1.2.0 (1.2.1: media remembered where they are, Linux playback through `doc.stream`) · **Permissions:** `files`, `media`, `screen`, `camera`, `microphone`, `network` · **Branch:** `bloodmedia`
- **What it does:** three workspaces. **Edit**: a timeline editor (video and sound tracks; video, audio, image, drawing, model, text and colour clips; move between tracks, trim, split, snap, copy/paste, undo) with keyframes on any ◆ property, a preview where clips are dragged and resized, export to MP4/WebM, `.bmproj` projects. **Stage**: a VTuber model live (face tracking, voice, mouse, idle, triggers), backgrounds, stage recording. **Model**: make `.bgmm` models from a `.bgsi` drawing or any 3D file and rig them; convert 3D models. Record menu: screenshot and screen recording (the app's), camera and voice recording (here). **Recordings are Blood Media Multi Files (.bmmf)** (1.1, setting `recordFormat`): voices as lossless 24-bit FLAC, camera videos with WebCodecs' coded pictures and sound kept as they are, screen recordings with every packet of the app's MP4/MOV/WebM kept (`BMRec.toBmmf`; a file that cannot be turned into one stays as it was, with a note).
- **Files:**
  - `js/project.js` (`BMProject`): the project model (documented at the top of the file), `.bmproj` codec registered with `BFDoc` (`bmproj` v1; `embed` holds packed media as byte streams), `P.split`, `P.activeAt`, `P.fits`, snapshot undo (`P.History`).
  - `js/media.js` (`BMMedia`): import (`importDocs`: desktop documents are kept by `files.remember` and found again by path; phones and recordings are copied to `media/<id>.<ext>` with `files.keep`/`files.write`), `resolve(m)` → `{ url, stream }` (module files go through `files.share` to get a playable `stream`), probing, thumbnails, decoded sound (`audioBuffer`), waveform peaks, drawings (`docs2d`) and models.
  - `js/render.js` (`BMRender`): the compositor (`draw`, `drawExact` waits for video seeks), one video/audio element per clip (kept attached, hidden: WebKit plays only attached media), a 3D scene per model clip rendered by one shared WebGL renderer, `frame`/`hit` for the preview.
  - `js/player.js` (`BMPlayer`): the timeline clock with every media element kept in step (drift corrected at most once a second; a pending seek never pauses a playing video).
  - `js/timeline.js` (`BMTimeline`), `js/inspector.js` (`BMInspector`), `js/app.js` (wiring, files, export dialog, shortcuts, autosave in storage key `autosave`).
  - `js/encode.js` (`BMEncode`): `formats(w, h, fps, audio)` from `VideoEncoder/AudioEncoder.isConfigSupported` (H.264 level from the size, VP9, VP8; AAC or Opus; MediaRecorder only where WebCodecs is missing), `Encoder` (WebCodecs → `lib/mp4-muxer.js`/`lib/webm-muxer.js`, MIT), `mix` (OfflineAudioContext with volume/fade curves), `exportProject` (frame by frame), `Recorder` (live canvas + microphone through an AudioWorklet).
  - `js/bmmfrec.js` (`BMRec`, 1.1): `collector({ video, audio })` takes WebCodecs' chunks in place of a muxer (`Encoder` with `fmt.muxer === 'bmmf'`; codec ids from `vmux`/`amux`, CodecPrivate from `decoderConfig.description`, an OpusHead made when there is none) and writes a .bmmf (`write`: clusters at key frames about every 2 s, times in ms); `FlacRecorder` (FLAC in `js/flac-worker.js`, the FLAC header as CodecPrivate, packets with their lengths); `toBmmf(bytes)` (Matroska/WebM through `BMMF.fromMatroska`; MP4/MOV through its own reader: `stsd` avc1/avc3/hvc1/hev1/av01/vp09/vp08/mp4v/mp4a (esds; MP3)/Opus (dOps)/ac-3/ec-3/sowt/twos/lpcm/fLaC, `stts`/`ctts`/`stsc`/`stsz`/`stz2`/`stco`/`co64`/`stss`, the edit list's start; fragmented MP4 is refused); `playable(bytes)` → `{ blob, mime, kind, duration, width, height, hasAudio }`: the same packets in MP4 (`lib/mp4-muxer.js`: H.264, HEVC, VP9, AV1 with AAC or Opus; decode times from the sorted presentation times for B-frames), WebM (`lib/webm-muxer.js`: VP8, Vorbis) or a `.flac` file (FLAC alone); `info(bytes)`.
  - `js/flac.js` (`FLAC.encoder({ rate, channels, bits, block })` → `push(channels)`, `flush()`, `header()`): linear prediction orders 1–12 (Tukey-windowed autocorrelation, Levinson-Durbin, 15-bit coefficients) and fixed predictors 0–4, each tried and the smallest kept, left/side, side/right and mid/side, partitioned RICE2 with the partition order and parameters chosen from partition sums, constant and verbatim blocks; checked sample for sample with ffmpeg; smaller than `flac -compression_level 8` on the tested sound.
  - `js/media.js`: `.bmmf` media (`typeOf`, `MIME`) resolve to `{ url (the .bmmf), stream (an object URL of `BMRec.playable`), playable }`; `probe` makes a .bmmf without pictures sound; `audioBuffer` decodes the playable copy; `pack` keeps the .bmmf.
  - `js/tracking.js` (`BMTracking`): MediaPipe Face Landmarker installed on first use from the npm tarball of `@mediapipe/tasks-vision` (gunzip + tar in the module) and Google's `face_landmarker.task` into `mediapipe/`; it gets a page canvas for its WebGL work (WebKitGTK has no WebGL on OffscreenCanvas). Inputs (`TR.LIST`): the 52 ARKit blendshapes plus blink, mouthOpen, smile, browsUp/Down, lookX/Y, headYaw/Pitch/Roll (mirror-like), faceX/Y, voice, mouseX/Y, breath, blinkAuto; `TR.manual` overrides for testing.
  - `js/stage.js` (`BMStage`): loads a `.bgmm` (2D: `BGSI.render` with channels and bone poses; 3D: GLTFLoader, VRM 0/1 expressions and humanoid bones from the glTF extensions, other rigs by bone names), rig evaluation (bindings with ranges and smoothing, triggers, clips, idle), bones turned about the viewer's axes, `autoBind()` (ARKit/VRM/name heuristics). Rig format: top of the file.
  - `js/vtuber.js` (`BMVTuber`): Stage and Model UIs, model creation (GLB/VRM bytes kept as they are; other 3D formats converted to GLB), `.bgmm` save with a preview, 3D export.
  - `js/model3d.js` and `lib/` (three bundle, blend, bgmm, bgsi …): the same as BleedingGallery's; notices in `THIRD_PARTY.md`.
- **Files it owns:** `.bmproj` (`application/x-bloodmedia`), `.bgmm` (`model/x-bgmm`), both PNG previews. Opens video, audio and 3D files as an editor.
- **Widgets:** none.
- **Settings:** `recordFormat` (select, `bmmf`; `classic`: MP4/WebM videos, M4A/WebM sound as before 1.1): the format of recordings. `size` (select, 1920x1080), `fps` (select, 30): new projects. `pngNames` (toggle, true): on phones projects and models are saved as `name.bmproj.png` / `name.bgmm.png` (`U.saveDoc`); `U.ext` and `U.stem` read such names; damaged files are repaired on open (`U.repaired`).
- **Storage keys:** `autosave`: `{ at, project, doc }` of unsaved work.
- **Platform notes:** Linux (WebKitGTK) has no MediaRecorder and no H.264/AAC encoder: exports are WebM VP9/VP8 with Opus; GStreamer codecs decide what plays (gstreamer1.0-libav for H.264/AAC). Windows/Android WebViews export MP4. Face tracking needs WebAssembly SIMD and WebGL2.
- **Tests:** *1.1:* `node --test 'tests/*.test.mjs'` (10 tests, Node 20+ with `ffmpeg`): the FLAC encoder sample for sample (silence, sine, a voice on both channels, noise, full scale, 16/24-bit, mono, odd lengths, 44.1 kHz) and smaller than a quarter of PCM on a voice; MP4 (x264 with B-frames, AAC), MOV, WebM (VP8, Opus) and MP4 with Opus → .bmmf with every packet the same, and their playable copies too; a FLAC voice .bmmf played from its .flac copy; the collector fed WebCodecs-like chunks. Chromium with a fake camera and microphone: a voice recording (A_FLAC 48 kHz 24-bit), a camera recording (H.264 + Opus where there is no AAC encoder), an MP4 turned into a .bmmf as a screen recording, a .bmmf imported, all on the timeline with thumbnails and waveforms, their sound decoded, a copy saved. Chromium: import of five kinds, placement, preview, playback, shape-key keyframes, split/undo/redo, trim and move by mouse (sliding against neighbours), titles, preview dragging, export checked with ffprobe and a frame read back, `.bmproj` round trip; 2D and VRM rigs, triggers, clips, green screen, MediaPipe tracking from a fake camera showing a real face (head tilt follows), stage recording, `.bgmm` round trip, `.blend` → model. In the app on Linux: install and file types, import from the standard folders, loopback playback in step, VP9/Opus export, save → restart → reopen with remembered media, 2D and VRM models, stage recording, MediaPipe install and tracking from a video, screenshot (15 checks).
- **Changelog:** 1.0.0: first release. 1.0.1: `.bmproj.png`/`.bgmm.png` on phones, repair of files damaged on Android. 1.0.2: reads `.bgsi` format 3; drawings open in the worker (`BGSI.loadAsync`). 1.0.3: drawings with smooth pictures (format 4, `lib/smooth.js`). 1.0.4: drawings with zoom frames (BloodGraphics 1.3). 1.1.0: recordings as Blood Media Multi Files (.bmmf) by default (voices lossless FLAC), .bmmf import, a save button for every media file, camera recordings with sound where only Opus can be encoded.

### BleedingMaps (`bleedingmaps`)
- **Branch:** `bleedingmaps`; **version:** 1.4.0; **licence:** GPL-2.0-only; **author:** GMWester; **minAppVersion:** 1.2.0 (uses `files` with ranges, `net`, `location`; resume/cancel of downloads with 1.2.2)
- **Search (1.3):** one search (`findPlaces(q, { route })` in `js/app.js`) for the bar at the top (`#q`, `#results`, the magnifier button `#q-go`) and for the start and destination in the Directions panel (`#dir-q` in the chooser, results inline, `route: true` leaves out whole maps and countries). `searchField(input, box, { pick, route, forRoute, empty })` wires a field: results 180 ms after typing; Enter or the **Search online for "…"** button (`.results .more`) adds Nominatim results (`findOnline`, only when asked, never while typing, per its usage policy; off with the `onlineSearch` setting). Groups in order: Coordinates (`lat, lon`), Saved places, Addresses, On your offline maps, Cities (Natural Earth places of `data/world.json`), and for the top bar only Your maps (country maps and detailed areas) and Countries and regions (every map of `data/catalog.json`; choosing one fits it, then the download chip offers it). Rows: `.r` with `.pick` (name and plain description with the distance) and `.go` (directions there: `routeTo`). *Result pins (1.4):* every row with a place (not whole maps or countries) gets a number (`.num` badge) and a numbered pin on the map: `setPins(rows, owner, choose, q)` puts them in the renderer's `results` overlay (`{ items: [{ lon, lat }], active }`, drawn by `numberedPin` in `js/render.js`, the highlighted one larger and on top); pointing at or focusing a row highlights its pin (`highlightPin`); the sticky `.res-head` says how many there are and **Show on the map** (`showPinsOnMap`) hides the list, fits all pins (`fitPins`) and shows a banner (List, ×). A tap on a pin (`MapView.resultAt`, checked before features; `onTap` gets `{ result }`) calls the field's `choose(i)`: in the top bar `chooseResult` opens the place card titled "Result i of n" with ‹ › (`.res-nav`, pans when the pin is off screen) and keeps the other pins; in the Directions chooser it picks that start or destination. Pins go away when the search is cleared (`clearPins`), with `routeTo`, or when a chooser picks; closing the card only removes the highlight. `window.__bleedingmaps.searchPins` for tests. Names come from `nameLists()` (each map's `index` once prepared, else its `places`; detailed areas' `names.json`) plus `namesNear` around the middle of the map (cached per view); normalised names (lower case, accents removed) are kept per list in a WeakMap, so typing costs about 30 ms on 130 000 names. Ranking: prefix match, whole-name match, towns/cities/villages/suburbs whose name starts with the query, then log distance (weighted more for non-towns). A query of one letter matches name starts only. `searchNote()` says which maps are still being prepared for search (and starts `indexMaps`).
  - Addresses: `splitAddress(q)` reads "street number" or "number street"; streets of that name (road classes) are taken nearest first (≤ 7 pieces at least 2 km apart) and `BM.offline.addresses(street, number, lon, lat, km)` decodes the blocks around each: Mapsforge keeps a building's or entrance's `addr:housenumber` but not its street, so a house counts when it is within 80 m of a way of that name and no other named street is nearer (ranges like `10-14` and lists `12;14` match). Detailed areas have their addresses as names ("Street 12") already.
  - Directions: `routeTo(row)` sets the destination (start: your location unless one was chosen) and `autoRoute()` finds the route at once, or when the location arrives (`directions.waiting`, checked in `onLocation`). Choosing a start or destination in the panel (search, My location, Choose on the map, saved places) also routes at once. The panel opens on the destination search when there is none.
- **Drawing, turning and compass (1.2):**
  - `js/render.js` `BM.MapView`: the map is drawn into a cached picture 35 % larger than the screen on each axis; `_compose` copies only the visible part of it (a plain shifted copy while only panning). New pictures are drawn by sliced generator jobs (`_startJob` / `_runJob`, about 7 ms per frame) over a frozen frame `F`, into a spare canvas that is swapped in when done (`_swap`). While the map moves, jobs aim where it will be in 300 ms (velocity from `_track`) at lower resolution (device pixel ratio ≤ 1.25); a sharp picture follows 180 ms after it stops. `draw(true)` draws at once (snapshots, widget).
  - Bearing `view.b` (radians): `setBearing`, `rotateBy`; `toScreen` / `toWorld` / `viewBBox` / `zoomBy` / `fitBounds` turn with it; labels stay upright. Two fingers turn the map after 12°; Shift+wheel turns it. `onRotate(b)` reports changes.
  - `js/compass.js` `BM.compass`: `watch(fn)` listens to both `deviceorientationabsolute` and `deviceorientation` (`webkitCompassHeading` on iPhone; `ask()` asks for the iOS permission from a tap and never blocks); `fromAngles(alpha, beta, gamma, screenAngle)` gives a tilt-compensated heading (the phone's top, or its back when held upright), smoothed. The app's frame allows `accelerometer`, `gyroscope` and `magnetometer` (app 1.2.3).
  - UI: compass button (`#compass`, rose and degrees); tap = heading up (the map turns with the phone), tap again = north up; dragging a turn gives free mode. The location arrow points to (heading − bearing): the GPS course when moving faster than 2.5 m/s, else the compass.
  - `js/icons.js`: `BM.poiIcon(tags)` → `{ g, c }` and `BM.drawPoiIcon(ctx, icon, x, y, r)`: about 70 glyphs in 12 colour groups (food and drink, shops, money, fuel and car, health, transport, lodging, sights, sport and leisure, worship, public services, education) chosen from amenity/shop/tourism/leisure/religion/healthcare/office/craft tags; the name goes below the icon.
- **Country and region maps (1.1):** Mapsforge binary maps (OpenStreetMap data, ODbL) from `download.mapsforge.org/maps/v5/`, mirror `ftp-stud.hs-esslingen.de/pub/Mirrors/download.mapsforge.org/maps/v5/` (used when the first fails; a whole download uses one source).
  - `data/catalog.json`: `{ base, mirror, made, maps: { "europe/sweden": { size, date, bbox, parts?: [[south, north, estimatedBytes]] } } }` for every map (415). Big maps (> 260 MB) have parts: bands of tile rows of about 160 MB, planned from the row sizes of the map's middle zoom interval, each cut moved to the emptiest row edge within ±20 % so cities stay whole; slivers under a quarter are merged. Rebuild it with `tools/crawl.py` (server listing + 64-byte header of every file) and `tools/catalog.cjs` (plans the parts with the reader below); about 15 minutes.
  - `js/mapsforge.js` (`BM.MF`): reader of the Mapsforge format v3–v5 from the published specification: header (tag lists, zoom intervals, optional fields), 5-byte index entries with the water flag, cumulative zoom tables, POIs and ways with single/double delta, variable tag values (`%b %h %i %f %s`), names in several languages (`\r` / `\b`), label positions. Coordinates are rebuilt in whole microdegrees from the tile corner cut toward zero, like the writer, so a node has the same coordinates in every tile. `MapFile(read, { rows, lang })`: `rowBlocks(sub, row, c0, c1)` reads a whole row of blocks with one range; `rows` limits a part to its band.
  - `js/offline.js` (`BM.offline`): catalog tree and names (`nameOf`, `partName` with the biggest Natural Earth city of the part inside the country), maps covering a point (`covering`), downloads (`download(path, part)`: whole map = one `files.download` with `resume`; part = header (64 KB), then per zoom interval the index slice of its rows (+1 entry) and the matching data slice, each a `Range` download, and a final check that the server's file date did not change; `ranges` keeps the original offsets), `cancel`, `remove`, `checkUpdates` (64-byte header), `update` (new id, old map kept until done). Drawing: `blocksFor(bbox, z)` (sub-file for the zoom, blocks deduplicated across a map and its parts, ≤ 320), `load(entry)` (requests of one tick grouped per row) → the tile format below with feature ids `x<base>.<x>.<y>.<p|w><n>`, `natural=sea` / `nosea` as classes `sea` / `nosea`, water-flag blocks as a sea square. Search: `places(m)` (place POIs of the middle interval), `index(m)` (every name of the top interval, one per name and kind per ~2 km square, `maps/<id>/names.json`, built in the background after a download; about 9 s for the 105 MB south of Sweden, 131 620 names, on a desktop), `namesNear(lon, lat, km)`, `addresses(street, number, lon, lat, km)` (see Search). Directions: `routeTiles(points, mode)`: blocks of the top interval in a band along the straight line (rectangle for trips under 30 km), every road within 2–6 km of both ends and main roads (motorway … tertiary) elsewhere for cars; `BM.buildGraph` joins road pieces that Mapsforge cut at tile edges (`stitch`: a loose end within 30 m of the same road's segment, by highway, name and ref, respecting one-way).
  - Storage key `mfmaps`: `[{ id ("europe/sweden" or "europe/sweden#3"), path, part, name, bbox, size, date, state: done|downloading|paused|error, file | ranges + rows, indexed, newer }]`; files under `maps/<id with / and # as _>/`.
  - Renderer: `BM.DRAW_ORDER` draws `sea` and `nosea` first, each filled on its own (they overlap); blocks of country maps skip the coastline-based sea; world cities are not labelled over country maps from zoom 5; up to 420 decoded blocks are cached.
  - UI: Maps panel (country maps, then detailed areas), Download maps panel (here, filter, continents → countries → regions/parts), a chip on the map offering the map for the place on screen (`suggestMap`), search results grouped and named with plain words (`kindWord`).
- **Detailed areas (Overpass, since 1.0):** Offline OpenStreetMap maps with every tag.
  - The user selects an area (a draggable box, the visible area, or 2/5/20 km around them) and the kinds of data to download (`BM.CATEGORIES`: roads, paths, transit, water, land use, leisure, buildings, addresses, places, amenities, shops, tourism, health, offices, boundaries, utilities, aeroways, barriers, or "everything" `nwr[~"."~"."]`).
  - Data comes from Overpass in grid tiles. Tile size depends on data density (`BM.tileStep`). Tiles that are too large (Overpass `remark` runtime error, or HTTP 400) are split into quarters. Busy servers (HTTP 429/503/504) get backoff. Requests are sent one at a time with a 1 s pause, and downloads resume where they stopped.
  - Features:
    - canvas vector map in light and dark styles (follows the BloodFlow theme)
    - world base map (Natural Earth 1:50m, `data/world.json`)
    - sea areas built from OSM coastlines per tile (`js/water.js`)
    - labels with collision avoidance
    - GPS location and follow mode; long-press "I'm here" for manual location
    - offline search over all named features, plus world cities, plus optional Nominatim when asked (see Search)
    - tap any feature to see all its OSM tags
    - saved places
    - offline routing for foot, bike, car and wheelchair, with turn-by-turn steps, live navigation and re-routing
    - OSM update checks: a `nwr(newer:"ts");out count;` request per area, then per tile; only changed tiles are downloaded again, on a weekly/monthly/manual schedule
- **Files:**
  - `index.html`, `widget.html`, `style.css`, `data/world.json`
  - `js/geo.js`: Mercator helpers; integer coordinates `X = round(x·2^26)`
  - `js/categories.js`: data categories, Overpass selectors, feature classes, styles
  - `js/tiles.js`: query building, `processTile`, `downloadRegion`, update checks, server list
  - `js/water.js`: sea polygons from coastlines
  - `js/render.js`: `BM.MapView` and `BM.decodeTile`
  - `js/icons.js`: place icons; `js/compass.js`: the phone's heading
  - `js/route.js`: `BM.buildGraph`, `BM.route`, `BM.MODES`
  - `js/app.js`: UI
  - `js/widget.js`: the widget
- **Tile file format** (`files: tiles/<regionId>/<tileKey>.json`):
  - The file is `{ v: 1, key, bbox, ts, ox, oy, f: [[id, class, g, rings, tags]], refs }`.
    - `id`: `n|w|r` plus the OSM id.
    - `g`: 0 point, 1 line, 2 area.
    - `rings`: delta-encoded integer coordinates relative to `(ox, oy)`.
    - `tags`: all OSM tags.
    - `ts`: Overpass `timestamp_osm_base`, used for updates.
    - `refs`: tiles holding big shared features. Features larger than 4 tiles are stored once per area; the owners are listed in `files: regions/<id>/owners.json`.
  - Search index: `files: regions/<id>/names.json` = `{ tileKey: [[name, class, lon, lat, id]] }`.
- **Widgets:** `around-me`: "Around you" (wide; Android `image`). A live map around the GPS position at the `widgetZoom` setting. On Android it is a PNG snapshot sent by the widget page or the module every ~2 minutes, or after moving 150 m, while they run.
- **Settings:**
  - `units` (metric/imperial)
  - `defaultMode` (foot/bike/car/wheelchair)
  - `highAccuracy` (toggle, true)
  - `labels` (toggle, true)
  - `updateCheck` (weekly/monthly/off)
  - `onlineSearch` (toggle, true)
  - `server` (main/kumi/mailru/custom)
  - `customServer` (text): custom Overpass URL
  - `widgetZoom` (number 12–18, default 16)
- **Storage keys:**
  - `mfmaps`: country and region maps (see above)
  - `regions`: `[{ id, name, bbox, cats, step, created, updated, bytes, changes, error, tiles: { key: { key, bbox, done, bytes, ts, count } } }]`
  - `favorites`: `[{ id, name, lat, lon, note, created }]`
  - `view`: `{ lon, lat, z }`
  - `lastCats`: last chosen categories
  - `lastUpdateCheck`: ms timestamp
- **Platform notes:**
  - Location: native GPS on Android/iOS. On desktop it uses Windows Location, macOS Core Location or Linux GeoClue; WebKitGTK geolocation is allowed by the app.
  - Downloads run only while the module is open (modules unload when closed); unfinished areas offer "Continue" on the next start.
  - The Android home-screen widget can only refresh while BloodFlow runs.
- **Data licence:** map data © OpenStreetMap contributors (ODbL); attribution is shown on the map. Natural Earth is public domain.
- **Testing:** country maps in the app on Linux (tauri-driver): the catalog, downloading Monaco whole and as a part (test parts written into the installed catalog), drawing at zoom 8–17, search after the name index, car and foot directions, a real 121 MB part of Sweden (Skåne) in 75 s with Malmö–Lund and Malmö–Helsingborg by car; routing in Node on the downloaded files (`route-node.cjs` loads the module's scripts with stubs). Detailed areas: the session that built 1.0 used a mock Overpass server fed with a real OSM extract.
  - Get the extract: `pyrosm` ships `Helsinki.osm.pbf`.
  - Point the module at the mock: set the `customServer` setting to the mock's URL.
- **Changelog:** 1.0.0: first release. 1.1.0: country and region maps (whole or in parts) from Mapsforge with search everywhere and directions on them. 1.2.0: smooth map, compass, place icons. 1.3.0: search for places, addresses and route ends. 1.4.0: search results as numbered pins on the map (show all, tap a pin to choose it, step through them, also for the start and destination).

### BloodReEncoder (`bloodreencoder`)

- **Version:** 1.5.0 · **Needs app:** 1.2.0 (system decoding of HEIC/RAW: `media.decodeImage`; saving a Blob straight through from 1.2.1, older apps get its bytes) · **Permissions:** `files` · **Branch:** `bloodreencoder` (the same module was `bloodimageryconvert`, BloodImageryConvert, at 1.2.0 and `bloodconvert` up to 1.1.1; the `bloodconvert` id is now the universal converter below)
- **What it does:** converts pictures, animations, videos and sound, and **repairs** broken ones, one or many at once. The options panel switches between **Convert** and **Repair** (`opts.task`). Opens images, videos and (1.4) sound (`opens.mime` image/video/audio, `opens.role: "editor"`), and (1.5) every file for Repair (`opens.mime` adds `*/*`, as BloodConvert has; the extensions list stays, so the system's file associations do not change).
- **Repair (1.4):** `js/repair.js` (`Repair.run(file, { engine, deep, reencode, onStage, onProgress, readPicture, writePicture })` → `{ status: 'repaired' | 'fine' | 'failed', blob, name ("<name> (repaired).<ext>"), ext, fixed, lost, notes, check, error }`; `file = { name, size, read(from, to) → Promise<Uint8Array>, slice?(from, to) → Blob, input }`; `Repair.look(file, { engine })` → `{ verdict: 'damaged' | 'ok' | 'unknown', problems, kind }`, a quick look without repairing, shown in each row as files are added in Repair mode or when reading fails). Steps: number lists of BloodFlow 1.2.1 on Android (`BFDoc.unlist`) → videos hidden behind tiny pictures (1.4.1, `js/repair-hidden.js`: `RepairHidden.find(head)` → `{ picture, width, height, media: 'ts' | 'mp4' | 'mkv' | 'flv', at }` for a picture (PNG/JPEG/GIF/BMP/WebP) at byte 0 with a video within 1 KB of its end, or, when the picture has no end, five transport stream packet heads (sync byte, adaptation field control ≠ 0, scrambling ≠ 01, not `GIF8`) or an `ftyp` box in the first 64 KB; `RepairHidden.clean(reader, found, { onProgress })` keeps every TS packet or MP4 box exactly, reading 4 MB windows, skips pictures by their own length and other junk to the next packet or box, and builds a Blob from slices, or from the ranges read when the file has no `slice`; the rest is repaired by `Repair.run` on that Blob, and the picture is named once instead of the MP4 repair's junk) → the real kind from the contents (`Repair.kindOf`, `Repair.KINDS`; a transport stream named .mp4/.m4v/.mov is rebuilt as an MP4 with `-map 0:v? -map 0:a?`, or kept as .ts when the MP4 muxer refuses its streams; a wrong name is put right, e.g. a WebM called .mp4 comes back as .webm) → structure: `js/repair-mp4.js`, `js/repair-pictures.js`, `js/repair-sound.js` → FFmpeg (`-err_detect ignore_err -fflags +genpts+discardcorrupt`, `-c copy`) rebuilds other containers when a packet read (`-c copy -f null`) reports errors, when a video/sound file has no length (browser recordings), or an AVI has no index (`idx1`/`indx`) → with *Check every frame* (`opts.repair.deep`, on) every frame is decoded (`-v error -f null`); streams FFmpeg complains about (by decoder name) are re-encoded in the same codec (`videoEncoder`/`audioEncoder`: H.264 CRF 16 (also for HEVC: no x265 here), VP9/VP8/AV1, MPEG-4/2, MJPEG, WMV2, Theora, ProRes, and lossless codecs losslessly; AAC 256k, MP3 V0, Opus, Vorbis, FLAC, ALAC, AC-3, PCM …), sound with `aresample=async=1:first_pts=0` so gaps become silence; sound frames that players skip silently (FLAC CRC) are found by comparing the decoded length (`out_time_us`) with the stated duration → the result is read back to the end (`check`). Replacing originals (`opts.repair.where: 'replace'`) uses `files.saveTo` when the document is writable and the result has no remaining errors. DRM files (`encv`/`enca`/`sinf`) are refused; MP4s without a moov (recording cut off) report `code: 'nomoov'` (a reference file would be needed: not implemented).
  - `js/repair-mp4.js` (`RepairMP4.repair(reader, { name, look })`): finds the real start (junk before `ftyp`), walks the top-level boxes, and when the moov is missing or broken searches the whole file for `moov` candidates (the one with the most samples wins); parses moov tolerantly (boxes running past their parent are cut, broken `udta`/`meta`/`iods` dropped), expands the sample tables, checks spread-out samples against their bytes (H.264/HEVC NAL length chains, Annex B start codes, AV1 OBUs, MPEG-4 start codes, JPEG, ProRes `icpf`), tries other NAL length sizes, and finds data that moved by searching outwards (±8 MB) for the place where a whole sample fits exactly, confirmed on other samples; samples past the end are dropped (`lost`), zero time scales/durations guessed (mvhd/tkhd length, 25 fps, 90 kHz; sound: its sample rate, 1024), edit lists pointing outside the track removed, impossible `ctts` dropped, switched-off tracks switched on (one per kind, when none is on), Annex B converted to 4-byte lengths, a missing `avcC`/`hvcC` rebuilt from in-band SPS/PPS(/VPS) (hvcC parses the SPS profile/tier/level, chroma and bit depths). Writes `ftyp` (kept, or isom / qt / M4A / 3gp4 by extension) + moov (first) + mdat, samples in their original order (chunks = runs of one track), `co64` above 4 GB; unchanged samples are Blob slices of the source (no copies) when the reader has `slice`.
  - `js/repair-pictures.js` (`RepairPictures.repair(bytes, { name })`, `.sniff`): JPEG segments parsed tolerantly (information blocks whose length runs into the data dropped), standard Huffman tables (T.81 K.3) inserted when a scan needs missing ones, cut-off sequential JPEGs decoded block by block (`scanRows`, with restart intervals; bits made up past a marker or the end never count) and cut after the last whole row of MCUs (unread bits set to 1, stuffing after 0xFF, SOF height patched), cut-off progressive JPEGs keep their complete scans (cut-off first DC scan: rows as above); trailing data after EOI is kept (motion photos). PNG: CRCs, junk between chunks, unknown critical chunks, IDAT inflated as far as it goes (fflate streaming) and whole rows re-deflated with the height patched, missing IEND. GIF: incomplete last frame dropped, trailer added. BMP: offsets, planes, image/file sizes, cut-off rows (bottom-up files keep the bottom of the picture). WebP: RIFF size, cut-off animations.
  - `js/repair-sound.js` (`RepairSound.repair(bytes, { name })`, `.kind`): WAV/RF64/BW64 data sizes of 0/0xFFFFFFFF/past the end (information chunks after the sound found by chaining known chunk ids to the end of the file), unfinished samples, RIFF size, ds64; AIFF/AIFC FORM/SSND sizes and COMM frame count; MP3 ID3v2 sizes that hide the first frames (the first run of three valid frames gives the real end).
- **Repair any file (1.5):** `Repair.run` asks `RepairKinds.identify(head, name)` first (after the hidden-video check, before `kindOf`); a non-media kind goes to `files(k)`. Order and safety: `kindOf` takes a picture after junk only for picture names (or none) and searches past byte 0 for `ftyp` only for MP4-family names (or none), so a PDF, ZIP or camera RAW with a picture inside is never "repaired" into it; a number list (BloodFlow 1.2.1) counts only when its first numbers are a known kind (a JSON list of small numbers stays JSON); without FFmpeg an unrecognised file fails at once ("What kind of file this is could not be recognised …"). `Repair.identify(head, name)` → `{ kind, label, group, media, danger }` for the page; `Repair.look` → also `label`, `group`, `note`, verdict `warning` (a program under another name; HTML or text under a never-text name, explained as a failed download with its title or first line). Repairers share `look(file, kind)` → `{ problems, note }` and `repair(file, kind, opts)` → `{ status, parts, ext, fixed, lost, notes, check, error }`; kinds without one are checked (`RepairKinds.check`) and left alone. A repaired file of another kind is never written over the damaged one in replace mode (note "kept as a copy").
  - `js/repair-kinds.js` (`RepairKinds`): about 70 kinds by signature (ZIP and its sub-kinds by entry names or `mimetype`, gzip, bzip2, xz, 7z, RAR, zstd, LZ4, cab, .Z, deb/ar, RPM, xar, ZIM, ISO (`CD001` at 32769), VHDX/VMDK/QCOW2, PDF (`%PDF-` at 0, or within 1024 bytes for PDF names), old Office (OLE2; kind from its UTF-16LE part names), RTF, PostScript, Type 1 fonts, DjVu, CHM, Mobipocket, binary plists, PE (DLL flag), ELF, Mach-O, Java class, DEX, WebAssembly, .lnk, TrueType/OpenType/collections, WOFF/WOFF2, SQLite, Access, Outlook .pst, TIFF/camera RAW, PSD, GIMP, glTF, FBX, Blender, DWG, MIDI, pcap/pcapng, torrents) and text by content (UTF-8, 8-bit, UTF-16 with or without BOM; runs of 8+ zero bytes allowed; HTML, XML (an SVG root is left to the picture repair), JSON (only when its start looks like JSON), text). `wrongName`: the extension is another known kind's, or there is none (extensions no kind has are an app's own names: LibreOffice's autocorrect ZIPs are .dat); text is wrongly named only under `binaryExt` names (a curated never-text list: .ts, .pub, .key … are shared with text). `danger` for programs and installers. Cheap checks (`check(file, kind)` → problems): sizes stated in headers (7z start header CRC, cab, ZIM, ISO, DEX, WOFF, glTF, PE sections and certificate, ELF headers and segments, PSD sections and picture data, SQLite pages), ends (bzip2 end marker, xz footer, .pfb segments), MIDI tracks, WebAssembly sections, TIFF IFD0 strips/tiles, font tables and their checksums, OLE table sectors, RTF groups, JSON brackets. `named(kind)`, `namedExt(ext)`, `addMediaKinds(KINDS)`.
  - `js/flate.js` (`Flate`): `crc32(bytes, crc)`, `crcRange(file, from, to)`, `inflateRange(file, from, { to, piece, onData })` → `{ ok, end, size, crc, error: 'cut off' | 'damaged' }`, reading 4 MB pieces; the end of a deflate stream comes from fflate 0.8's `Inflate` state (`s.f && !s.l`; end = pushed − `p.length` + ⌈`s.p`/8⌉; tests guard it). Damage inside a block often still decodes: callers compare CRC and size.
  - `js/repair-zip.js` (`RepairZip.scan(file, { verify, at })`, `look`, `repair`): the end record (zip64 locator/record, prefix shift = junk), the table of contents read through a 1 MB window, each entry's local header checked; without a good table the local headers are walked (sizes after the data: deflate's own end, then the descriptor; stored or locked: the descriptor whose size is the distance; resync on the next plausible `PK\3\4`); every entry verified (deflate unpacked, stored CRC'd; locked and unknown methods kept unchecked). Rebuild: each kept entry's bytes (header, data, descriptor) copied as they are (`slice`, or read in pieces), a fresh table (attributes from the old one where it could be read; zip64 fields when needed) and end records; the result is scanned again. Notes: locked entries, the main part lost (Word/Excel/PowerPoint/OpenDocument/EPUB), APKs must be signed again.
  - `js/repair-pdf.js` (`RepairPDF.check(bytes)`, `look`, `repair`): a value parser (keeps each dictionary value's text range in `$raw`), the index from `startxref` (classic tables and xref streams, `/Prev`, `/XRefStm`; PNG predictors), every entry checked (`n g obj` at its offset; object stream members). Rebuild: every `n g obj` found (headers inside stream data skipped), the last definition of each number wins (object streams unpacked), trailer values from the last trailer or xref stream (`/Root`, `/Info`, `/ID`, `/Encrypt` copied as text); a lost catalog or page list is made again from the `/Type /Page` objects (no pages are made up from page contents alone: their size and font names went with them); the file is kept up to the last complete object, then a classic table (linked free list) or, when objects live in object streams, an xref stream. Damaged FlateDecode streams are counted (not for locked PDFs); a PDF whose index is right but whose streams are damaged is not changed.
  - `js/repair-archives.js` (`RepairArchives.gzip`, `.tar`, `.tarWalker()`): gzip members one after another (CRC and size checked; zeros after the end are padding, other bytes junk that is taken off); cut off or damaged: unpacked once to count what is good (for a tar inside: up to its last complete member), unpacked again and packed with `fflate.Gzip` (original name and time), a tar ended with 1,024 zero bytes; tar headers by checksum (signed too), base-256 sizes, PAX/GNU long names, resync after a damaged header, kept members copied byte for byte.
  - `js/repair-text.js` (`RepairText`): runs of zero bytes found in 4 MB pieces (UTF-16: whole zero characters only) and left out; the kind's own check (JSON) judges the result.
  - Page (`js/app.js`): `Formats.known(kind)` says what Convert reads; other files get `it.other` (Repair's identification; TIFF/PSD/RAW stay pictures where the page reads them), a file icon, their kind as meta, "Only Repair works on this kind of file" in Convert mode, and are left out of Convert. When only such files are in the list, the page switches to Repair. The picker offers every file (`*/*`) in Repair mode.
- **Blood Media Multi Files (1.4):** `F.kindOf` sees the signature (a video, sound once the probe finds no pictures); `inputOf(it)` gives FFmpeg `{ bmmf: layout, blob | url }` (`BMMF.matroskaLayout` once per file over `Source.range`; the worker is BloodExtractor's and reads the Matroska view) named `input.mkv`. Output formats `bmmf` (FFV1 + FLAC by default; H.264, VP9, AV1 with Opus or AAC) and `bmmf-sound` (FLAC): FFmpeg writes Matroska (`-f matroska`), `Media.convert` puts its packets into a .bmmf (`res.mkv` kept for `Media.check`, which compares frame for frame on it). Repair: kind `bmmf`; `Repair.look` checks every chunk's CRC by ranges; `Repair.run` writes a file again with `BMMF.rebuild` when it was never finished or has damaged parts (`fixed`/`lost` say which). `lib/ebml.js`, `lib/bmmf.js` are BloodExtractor's.
- **Memory (1.4):** added files are not read whole any more: `js/source.js` (`Source.ofDoc/ofFile/ofBytes`, `head`, `range` (HTTP `Range` on `doc.url`, or a stopped stream), `bytes`, `input`) keeps a reference and the first 64 KB; FFmpeg's worker mounts inputs as lazy files (`js/lazyfile.js`: `LazyFile.mount(FS, path, { size, read(from, to) })`, 1 MB pieces, 16 kept; `blobSource` (FileReaderSync), `urlSource` (synchronous range requests to `doc.stream || doc.url`, like BleedingGallery's workers; without ranges the file is fetched whole into a Blob once)); `Engine.run` files may be `Uint8Array`, `{ blob }` or `{ url, size }`. Results are Blobs (`it.out.blob`); *Save all* streams a stored .zip into Blob pieces (`fflate.Zip` + `ZipPassThrough`). Before 1.4 every added file was held whole in memory and copied twice per FFmpeg job: three 190 MB videos needed 2.7 GB while being added (1.25 GB now) and about 3 GB while converting (about 1.6 GB now); several bigger videos crashed the module.
- **Picture formats (`Formats.FORMATS`, `engine`):** JPEG XL, JPEG XR (`codec`: codec worker); AVIF (FFmpeg libaom AV1 still into IVF, alpha as a second monochrome AV1, container written by `Writers.avif`: ftyp/meta (hdlr, pitm, iloc, iinf, iref auxl, iprp: av1C from the sequence header, ispe, pixi, colr nclx BT.709/sRGB/BT.601 full range, auxC) /mdat; options speed (cpu-used 8/6/4), chroma 4:2:0/4:4:4, 8/10-bit); WebP (FFmpeg libwebp: lossless/lossy, preset, method from effort; canvas when FFmpeg is missing); PNG (codec worker; palettes of 256/64/16/4/2 colours with transparency per entry from `Writers.quantize` (median cut in RGBA, see-through pixels get their own entry, exact when the picture has that few colours, Sierra Lite/Floyd–Steinberg/ordered dithering) written by `Writers.pngIndexed` (1/2/4/8-bit, PLTE + tRNS) — FFmpeg 5.1's palette filters only know on/off transparency; FFmpeg for grey and best compression); JPEG (FFmpeg mjpeg: `-q:v` from quality, `yuvj420p/422p/444p`, optimal Huffman; canvas fallback); GIF (palette, colours, dithering, 1-bit transparency); JPEG 2000 (lossless `dwt53`, lossy `dwt97int`, JP2 or J2K; no transparency: FFmpeg 5.1's encoder takes no RGBA); JPEG-LS; TIFF (LZW, Deflate, PackBits, none); BMP (32/24/16/8/1-bit); ICO (sizes 16–256, PNG or BMP inside) and ICNS (16–1024, PNG entries) by `Writers.ico/icns` (pictures fitted into each square); TGA (RLE); QOI; OpenEXR (half/float, ZIP16/ZIP1/RLE/none, `-gamma 2.2` to linear); Radiance HDR (`Writers.hdr`: RGBE with run-length rows, sRGB → linear); PFM; DDS (`Writers.dds`: BC1/BC3 with principal-axis endpoints, or RGBA, mipmaps); PPM, PGM, PBM, PAM, PCX (24-bit or palette), SGI and Sun Raster (RLE), XWD, XBM, FITS (RGB), DPX (8-bit with transparency, 10/16-bit RGB); PDF (`Writers.pdf`: Flate with an SMask, or JPEG; picture size, A4 or Letter); SVG (lossless: the PNG inside; lossy: the BloodGraphics converter's flat shapes through `BGSI.toSVG`); farbfeld; WBMP (Floyd–Steinberg); `.bgsi` as before. Options of a format: `options: [{ id, label, type: 'select' | 'check' | 'sizes', def, choices, when(o, lossless) }]`, values in `opts.fo[formatId]`; `alpha` may be a function of them (BMP keeps transparency only at 32-bit); `exactWhen(o)` says when a lossless format is exact (palette PNG, 8/16/1-bit BMP and palette PCX are not, so no "not identical!"); `quality: false` hides the slider. Lossless/lossy and quality are kept per group (`opts.modes[group]`; pictures default to lossless at 90, animations and video to lossy at 75 in `opts.vquality`).
- **Animation, video and sound formats (`Media.FORMATS`):** GIF (animated: colours, dithering, palette per moving part `stats_mode=diff` + `diff_mode=rectangle`, whole frames or one per frame, repeat), APNG (lossless, `-plays`), animated WebP (`libwebp_anim`, lossless or lossy), every frame as PNG/JPEG/WebP/BMP/TIFF/QOI in a .zip; MP4 H.264 (x264, CRF from quality, preset, 4:2:0/4:4:4, lossless `-qp 0` 4:4:4, `+faststart`) and AV1 (libaom `-crf -b:v 0 -cpu-used`); WebM VP9 (alpha as `yuva420p`, lossless RGB as `gbrp`), VP8 (alpha), AV1; Matroska with a choice of H.264/VP9/AV1/MPEG-4/MJPEG and Opus/AAC/FLAC/Vorbis/MP3/AC-3; Matroska FFV1 level 3 (`bgr0`/`bgra`, slice CRCs) + FLAC; QuickTime ProRes (`prores_ks`, Proxy … 4444 XQ, 4444 with 16-bit alpha) + 24-bit PCM; QuickTime H.264/PNG/QuickTime Animation/MJPEG; AVI MJPEG/Xvid/HuffYUV (`ffvhuff`)/Ut Video; Ogg Theora+Vorbis; MPEG-2 PS (frame rate made 25 when the source's is not an MPEG-2 rate) + MP2; MPEG-TS H.264; FLV H.264; 3GP (Baseline, ≤ 352 × 288, mono 22 kHz AAC); WMV (wmv2 + wmav2); Y4M; MP3, M4A (AAC), Opus, Ogg Vorbis, FLAC, WAV. Lossless asked of a codec that has none uses FFV1 (MKV), HuffYUV (AVI) or PNG (MOV). Common options (`opts.mo`, `Media.COMMON`): `vsize` (height, never enlarged), `fps`, `start`/`end` (seconds or m:ss; `-ss` before the input, `-t` after), `audio` keep/remove, `abr`, `still`, `frameAt`.
- **Files:** `js/engine.js` (`Engine`: `run(args, files, { read, dirs, onProgress, duration })`, `probe` (parses FFmpeg's input log: container, duration, video codec/pixel format/size/fps/rotation/alpha, audio), `frame` (one frame as RGBA through `-f rawvideo`), `encodePixels`, `cancel`, `available`), `js/ffmpeg-worker.js` (module worker: compiles `lib/ffmpeg/ffmpeg-core.wasm` once, a fresh FFmpeg instance per job, `-progress pipe:1` lines as progress messages, outputs read from its MEMFS), `js/writers.js` (`Writers`: ICO, ICNS, AVIF (and `avifItems`/`ivf` to check AVIFs with dav1d where the web view has no AVIF decoder), PDF (+ `readPdf`), DDS, HDR (+ `readHdr`), farbfeld, WBMP, PAM (frames for FFmpeg), SVG), `js/formats.js` (`Formats`: `kindOf` (content first, then extension; videos by ftyp brand, EBML, RIFF AVI, Ogg, FLV, MPEG-PS/TS, ASF, MXF), `animated`, `read`, `write`, `check`, `FORMATS`, `optionValues`, `keepsAlpha`), `js/media.js` (`Media`: `FORMATS`, `build` (the FFmpeg command), `convert`, `check`), `js/app.js` (list, grouped format menu, options built from the format descriptions, video options, convert queue with Stop, saving; `window.__bloodreencoder`), `js/codec-worker.js`, `js/decoders.js`, `js/convert-core.js`, `lib/` as before, `lib/ffmpeg/` (FFmpeg 5.1.9 without threads from the `ffmpeg-single-thread` branch, which the `bloodconvert-sync` workflow fills: the same build as BloodConvert's, `ffmpeg-core.wasm` unpacked; sources in `wasm/README.md`).
- **Widgets:** none. **Settings:** none. **Storage keys:** `options`: `{ task: 'convert' | 'repair', repair: { deep, reencode, where: 'copy' | 'replace' }, format, mode, modes: { picture, animation, video, audio }, quality, vquality, effort, look, scale, alpha, background, check, fo: { formatId: { option: value } }, mo: { vsize, fps, start, end, audio, abr, still, frameAt } }` (1.2's single `mode` becomes `modes.picture`).
- **Platform notes:** FFmpeg runs on one core in a module worker (needs module workers: every current web view); without it the FFmpeg formats and the video groups are hidden and WebP/JPEG fall back to the canvas. AVIF results are checked by the web view where it reads AVIF, elsewhere by decoding their AV1 items with dav1d. Big videos are held in memory three times (page, worker, FFmpeg's MEMFS). On phones `.bgsi` results are named `name.bgsi.png`.
- **Tests:** *1.5:* `node --test 'tests/*.test.mjs'`, 143 tests (also needs `zip`/`unzip`, `gzip`, `tar`, poppler's `pdfinfo`/`pdftotext`; LibreOffice when present): `flate`, `repair-kinds` (every kind, wrong names, cheap checks on whole and cut files), `repair-zip` (cut, damaged, descriptors, junk, zip64 with 70,000 entries, locked, OpenDocument order, without `slice` and in pieces of at most 8 MB; checked with `unzip -t` and Python's zipfile), `repair-archives`, `repair-text`, `repair-pdf` (own PDFs with classic and xref-stream indexes, LibreOffice's; checked with poppler), `repair-files` (through `Repair.run`/`look`). Also swept by hand: 8,000 system files identified and checked without one false claim; 190 ZIP-based files, 120 .gz files and 14 PDFs (LibreOffice and cairo) repaired whole and cut off; Chromium (`web-anyfile`): Convert leaves documents alone, the switch to Repair, five kinds repaired or explained, results passing `unzip -t` and `pdfinfo`, replace mode keeping a copy. *1.4:* `node --test 'tests/*.test.mjs'` (60 tests; `tests/bmmf.test.mjs`: a cut-off and a damaged .bmmf repaired, a whole one fine, a .bmmf converted to MP4, a lossless .bmmf identical frame for frame; Chromium: .bmmf files opened (picture and sound-only), converted to MP4 and to .bmmf, a cut-off recording repaired; earlier 56 tests, Node 20+ with `ffmpeg`, `ffprobe` and Pillow; `tests/harness.mjs` runs the module's own FFmpeg in Node (`moduleFFmpeg`, lazy mounts); every test damages a good file the way real files get damaged, checks that a strict reader (the system's ffmpeg, Pillow or Python's `wave`) rejects or mis-reads it, and that the repaired file reads without a complaint with the same frames/pixels/samples where they survived): lazy files (probing a 12 MB video reads under a quarter of it, conversions byte-identical), 18 MP4/MOV/M4A defects, 17 picture defects, 6 sound headers, 12 whole repairs (cut-off MKV, WebM without length, AVI without index, MP3 junk, FLAC frames skipped silently, damaged H.264 frames, cut-off fragmented MP4, wrong name, a good video, a cut-off JPEG, a file of zeros, quick looks). Chromium (Playwright, module served with the SDK): Repair on six files picked through the file chooser at 1280 and 390 px, every saved result plays without errors in ffmpeg; Convert of pictures, a GIF and videos unchanged; three 190 MB videos converted with the memory figures above. Not yet run in the real app (WebKitGTK). Before 1.4: Chromium (dev server, the CI build of FFmpeg), 178 checks: every input kind read (also JPEG 2000, DDS, DPX, SGI, Sun Raster, XWD, FITS, JPEG-LS, EXR, XBM, ICNS, farbfeld, WBMP and AVIF written by the module itself); every picture format written lossless and lossy from an opaque and a see-through picture and read back (lossless ones identical pixel for pixel, EXR half and float included); 22 option variants; every animation, video and sound format from an H.264 test video with sound (lossless H.264, VP9, FFV1, HuffYUV, APNG and animated WebP identical frame for frame; lossy video 40–46 dB; AV1 about 11 s for 2 s at 320 × 240), an animated GIF to MP4/WebP/APNG/WebM, an animated WebP back to APNG, transparency kept through VP9 WebM, a cut (0.5–1.5 s at 144p); the list converting a JPEG, a see-through PNG and a video to MP4 and to AVIF; 390 px phone layout; no page errors. Real app (WebKitGTK through tauri-driver): installs from a library, FFmpeg runs in the module worker, 14 picture formats (AVIF checked through dav1d), 10 animation/video/sound formats, the list converting a video to WebM. Not checkable in WebKit: animated WebP results (no `ImageDecoder`), so they say so.
- **Changelog:** 1.0.0: first release. 1.1.0: smooth `.bgsi` output by default (and reading format 4). 1.1.1: drawings with zoom frames (BloodGraphics 1.3). 1.2.0: renamed from BloodConvert (id `bloodimageryconvert`), `window.__bloodreencoder` for tests. 1.3.0: renamed BloodReEncoder (id `bloodreencoder`, new icon: a film frame in a turning arrow); videos and animations in and out (FFmpeg 5.1 without threads), 35 picture formats with their own options, transparency kept from VP8/VP9 WebM (libvpx decoders), Stop button. 1.4.0: Repair (videos, sound and pictures; see above), sound files accepted, files read piece by piece instead of held whole in memory (several big files at once no longer crash it), results kept as Blobs. 1.4.1: videos hidden behind tiny pictures (streaming sites put a 1×1 PNG in front of every piece; Repair took them for pictures and gave the whole file back as a .png, or an 8 MB one when the picture had no end) are taken out exactly and rebuilt (checked in Chromium: 8 pieces behind PNGs and an MP4 behind one, every frame the same); a transport stream named .mp4 becomes an MP4. 1.5.0: Repair takes any file: about 70 more kinds recognised and checked; ZIP-based files (Office, OpenDocument, EPUB, APK …), PDFs, .gz/.tar and text rebuilt from what survived; programs under another name warned about, pages saved instead of a download explained; a file of another kind no longer "repaired" into a picture or video found inside it.

### BloodTranslate (`bloodtranslate`)

- **Version:** 1.0.1 · **Needs app:** 1.2.2 (`files.download` with `resume`, `files.cancelDownload`) · **Permissions:** `files`, `network` · **Branch:** `bloodtranslate`
- **What it does:** the BloodFlow version of Universal Translator (github.com/GMWester/Universal-transator, a Flutter app by GMWester) with the same data: offline sentence translation with NLLB-200 distilled 600M (200 languages, CC BY-NC) or M2M-100 418M (100 languages, MIT), a Wiktionary dictionary from any language to any other (meanings, IPA, forms, etymology, synonyms, translations into a second language, inflected forms → lemma, reverse search by meaning), grammar rules of 3,500+ languages (WALS + Grambank) with a compare view, character charts (CLDR exemplars, every Unicode character of a language's scripts), speech with IPAReader, language names in 424 display languages, interface text in 12. Optional online Urban Dictionary tab.
- **Data:** dictionary packs = SQLite files from the `data-<edition>` releases of Universal-transator (`manifest-<ed>.json` lists `{ file, size, unpacked, sha256, langs: { code: { n, e } } }`; 20 editions; `wikt-<ed>-<lang|miscN>.sqlite.gz`; tables `entries(id, lang, word, norm, pos, data zlib-JSON)`, `forms`, `ipa`, `senses`, `tr`, `langs(code, …, g2p, chars)`, contentless FTS5 `gloss_fts`). Models = Xenova's quantized ONNX exports (`encoder`, `decoder`, `decoder_with_past`, `tokenizer.json`, `config.json`), downloaded from the `model-<id>` releases (Hugging Face as fallback), spec in `data/app_config.json`. Bundled: `data/*.json.gz` (languages, names per display language, grammar + docs, characters, char names; 3.8 MB).
- **Files:** `js/app.js` (pages translate/dictionary/grammar/characters/data, language picker, `window.__bloodtranslate` for tests), `js/packs.js` (`Packs`: manifests (`net.fetch`, cached in storage `manifest-<ed>`), `install` = `files.download('dl/<file>', url, { resume })` then `unpack`: gunzip with fflate while reading the .gz in 4 MB ranges, written as 8 MB pieces `packs/<id>/NNNN.bin`, CRC-32 and size checked against the gzip trailer and the manifest, .gz removed; `installAll` 3 at a time; `dbFor(lang, edition)`), `js/sqldb.js` (wa-sqlite async build with FTS5 + `ChunkVFS`: read-only, immutable, pages fetched with `Range` from `files.url` in 64 KB blocks, 48 MB LRU; one query at a time through a queue), `js/dictionary.js` (the queries of Universal Translator's dictionary.dart; search by meaning ranks exact glosses first, ignoring bracketed qualifiers), `js/models.js` (`Models`: download, `model(id, usePast)` reads the files 8 MB at a time and creates ONNX Runtime Web sessions with `env.wasm.proxy = true` (inference in ORT's worker), one thread without cross-origin isolation), `js/nmt.js` (greedy decoding with KV cache, no-repeat-3-gram, language tokens `__xx__` (M2M) or `xxx_Xxxx` (NLLB); tensors passed again are copied because the worker takes their buffers), `js/tokenizer.js` (tokenizer.json: Unigram/BPE, Metaspace, byte fallback), `js/translator.js` (neural when both languages are supported, else word by word + WALS 81A/87A reordering, marked approximate), `js/speech.js` (text → IPA from the packs' `ipa` table, learned `g2p` rules, letter table; IPAReader WebAssembly `vendor/ipareader/` with `bf_synth`), `js/langs.js`, `js/grammar.js`, `js/characters.js`, `js/i18n.js`, `js/io.js` (SDK files/storage, `readRange`, `readAll`, `crc32`), `vendor/` (wa-sqlite built with `-DSQLITE_ENABLE_FTS5` from wa-sqlite master + SQLite 3.54.1, ONNX Runtime Web 1.31.1 `ort.wasm.min.mjs` + `ort-wasm-simd-threaded.*`, fflate 0.8.4, IPAReader).
- **Widgets:** none. **Settings:** `voice` (select female/male), `speechSpeed` (number 1), `pitch` (number 0, semitones), `model` (select `auto` / model id), `fasterTranslation` (select `auto` = on computers, off on phones / `on` / `off`: also loads the cached decoder, ~2× faster, ~300–450 MB more memory), `urban` (toggle false).
- **Storage keys:** `ui` (pages, languages, recent languages, display `locale`), `installed` (`{ packId: { edition, langs, size, sha, chunks, chunkSize } }`), `models` (`{ id: { roles, date } }`), `manifest-<edition>`, `urban` (≤ 500 cached Urban Dictionary answers). Files: `packs/<id>/NNNN.bin`, `models/<id>/{encoder,decoder,decoder_with_past}.onnx`, `tokenizer.json`, `config.json`, `dl/` while downloading.
- **Platform notes:** M2M-100 needs about 1.9 GB of memory without the cached decoder (2.7 GB with it); on phones `fasterTranslation: auto` leaves it off. Dictionary packs of hundreds of MB are fine on every platform (only the pages a lookup needs are read).
- **Tests:** Chromium (test server standing in for the app's files/net APIs): real Danish and Dutch packs downloaded from the data releases, unpacked and queried (suggestions, entries, IPA, lemma of inflected forms, translation tables, search by meaning, Danish → Dutch through English senses), approximate translation without a model, M2M-100 in the page (en→nl, de→en, en→da), grammar rules and compare, characters, display languages, 360 px. Real app (WebKitGTK): install from a library, IPAReader speech, the Danish pack downloaded and queried through the app's file ranges.
- **Changelog:** 1.0.0: first release. 1.0.1: optional parts left out of a row no longer show as the text "null" (`kidsOf` filters `replaceChildren` arguments).

### BloodUnits (`bloodunits`)

- **Version:** 1.0.1 · **Needs app:** 1.1.0 (`net.fetch`) · **Permissions:** `network` · **Branch:** `bloodunits`
- **What it does:** unit and currency converter. 47 quantities (`js/units-data.js`: length … wavenumber) with about 660 listed units (US, imperial, cooking, nautical, astronomical, atomic, Planck, typography, Roman/Japanese/Chinese/Russian/Indian …), all 24 SI prefixes on SI units and binary prefixes on bits/bytes (parsed on the fly, a few listed per unit with `show`), compound units by expression (`kg·m/s²`, `W/(m²·K)`), temperatures as affine units (`affine: [scale, offset]`, base = v × scale + offset), reciprocal units (`inverse`: mpg, km/L ↔ L/100 km; compound reciprocals like `mi/gal` too). The box at the top converts free text (`parseConversion`: "5 ft 11 in to cm", "100 °F in C", "3/4 cup in mL", "20 EUR in USD"); ambiguous symbols are resolved by which meaning makes the conversion possible (`pt` pint/point, `C`/`F` coulomb/farad or °C/°F). Currencies: 330+ (fiat, crypto, metals).
- **Exchange rates (`js/currency.js`):** `SOURCES` fetched together through `net.fetch` (15 s timeout each, fallback URLs): Coinbase (`api.coinbase.com/v2/exchange-rates?currency=USD`, live), ECB via Frankfurter (`api.frankfurter.dev/v1/latest?base=USD`, fallback `api.frankfurter.app`), ExchangeRate-API (`open.er-api.com/v6/latest/USD`), fawazahmed0/exchange-api (jsDelivr, fallback `latest.currency-api.pages.dev`). Merged per currency in that priority (units per USD in `perUSD`, source per code in `from`, time per source in `times`); currencies no source sent keep their last value. `refreshIfStale(minutes)` on start, every minute while open (refreshes when older than the `refreshMinutes` setting), on `online` and when the page becomes visible. Offline: the last merged rates (storage `rates`), else `data/rates.json` (snapshot from the `@fawazahmed0/currency-api` npm package, 11 Dec 2026). The status line shows live/offline, the source and the age of the pair's rate.
- **Files:** `js/units-data.js` (catalogue, prefixes), `js/units.js` (`findUnits`, `parseUnit`, `parseQuantity`, `parseConversion`, `convert`, `fmt`), `js/currency.js`, `js/app.js` (chips, two-way converter, picker, all-units table, answer card; `window.__bloodunits` for tests), `data/rates.json`, `data/currencies.json`, `data/country-currency.json` (default currency from the language's region).
- **Widgets:** none. **Settings:** `digits` (number 10, significant digits), `grouping` (toggle true), `refreshMinutes` (select 5/15/60/360, default 15).
- **Storage keys:** `ui` (`{ cat, pairs: { cat: [a, b] }, a, recent }`), `rates` (`{ perUSD, from, times, fetched }`).
- **Tests:** Node: 81 exact conversions (NIST values, temperatures, fuel economy, prefixes, names, fractions, decimal commas, ambiguous symbols). Chromium: converter both ways, picker, table, free text, currencies merged from recorded answers of the four sources (priority, storage, offline), 360 px. Real app (WebKitGTK): install, conversions, built-in rates when the sources cannot be reached.
- **Changelog:** 1.0.0: first release. 1.0.1: optional parts left out of a row no longer show as the text "null" (`kidsOf` filters `replaceChildren` arguments).

### BloodConvert (`bloodconvert`)

- **Version:** 2.0.x, published automatically · **Needs app:** 1.2.0 (`files.onOpen`, `files.saveAs`) · **Permissions:** `files` · **Branch:** `bloodconvert` · **Licence:** GPL-2.0-or-later (upstream's licence; bundled components keep theirs: Apache-2.0 ImageMagick/pdf.js/Typst, AGPL-3.0 MuPDF …, see the branch's `THIRD_PARTY.md`)
- **What it does:** [Convert to it!](https://convert.to.it/) ([p2r3/convert](https://github.com/p2r3/convert)) inside BloodFlow: converts any file to any other format on the device (documents, images, video, audio, archives, fonts, 3D, data, e-books, game and niche formats), chaining tools when no single one does it. `opens: { role: "editor", mime: ["*/*"] }`, so it is offered for every file in *Open in…*.
- **Automatic updates:** `.github/workflows/bloodconvert-sync.yml` on `main` (daily at 05:41 UTC, and *Run workflow* with `force`) clones p2r3/convert `main`; when its commit differs from `upstream.json` on the `bloodconvert` branch it runs `tools/bloodconvert/patch-upstream.mjs`, `bun install`, `bun run build:prebuild ffmpeg` (Docker, about 21 minutes; skipped when the cache `bloodconvert-ffmpeg-<hash of the FFmpeg recipe, toolchains and the patch>` has it; the cache is saved with `actions/cache/save` right after the build and the prebuilt tarball uploaded as the artifact `ffmpeg-single-thread`, so a later failure keeps them), `bun run build:assemble` (without `--all`: clang is optional and left out), `vite build`, `bun run cache:build` (headless Chrome writes the format cache), then `tools/bloodconvert/assemble-module.mjs` (copies `dist/`, adds `tools/bloodconvert/module/`: `bloodflow-bridge.js`, `bloodflow-theme.css`, icon, LICENSE, README, THIRD_PARTY, validate workflow; writes `manifest.json` and `upstream.json` with the upstream commit) and `validate-module.mjs`, and pushes a commit to `bloodconvert` with the next patch version (2.0.0, 2.0.1 …). A failed step publishes nothing. A second job, `ffmpeg-branch` (`.github/workflows/ffmpeg-build-branch.yml`, also *Run workflow* by hand with a `run_id`), unpacks that artifact onto the branch **`ffmpeg-single-thread`** (`ffmpeg-core.js`, `ffmpeg-core.wasm.gz`, `ffmpeg-core.d.ts`, a README with the sources), which is not a module: BloodReEncoder bundles those files, and git can fetch them where Actions artifacts cannot be downloaded. New branches are created with `git init --object-format=sha256` (this repository is SHA-256).
- **Patches (`patch-upstream.mjs`; essential edits fail loudly when upstream changed what they patch, optional ones warn):** upstream builds FFmpeg 9 with WebAssembly threads, which only run in cross-origin isolated pages; module frames are not isolated (Android's web view never can be), and since FFmpeg 6 the ffmpeg CLI cannot be built without threads. So the ffmpeg requirement in `recipe/requirements.config.ts` is swapped for FFmpeg 5.1.9 (`tools/bloodconvert/ffmpeg-5.1/source.json`; `sha256: null` makes the script download the tarball and print its hash to pin) with upstream's patches except `make.patch`, plus `ffmpeg-5.1/bloodflow.patch` (the `ffmpeg-core.js` Makefile rule for 5.1, `-formats` printed in FFmpeg 7+'s layout that the handler parses, and `thread_count = 1` for every codec, so dav1d/libvpx/libaom/x264 start no threads). In `recipe/ffmpeg/build.sh`: no `-pthread`, `-sPROXY_TO_PTHREAD` or `-sDEFAULT_PTHREAD_STACK_SIZE` (checked), configure through `bf_ffmpeg_configure` (adds `--disable-pthreads`, leaves out `--enable-*` options FFmpeg 5.1 does not have, `libx265`, and the Apache-2.0 AMR encoders with `--enable-version3`, so the build stays GPL-2.0-or-later and BloodReEncoder (GPL-2.0-only) can use it; AMR is still decoded natively), x265, vvenc, opencore-amr and vo-amrwbenc not built (requirements removed too), libvpx `--disable-multithread`, x264 `--disable-thread`, libaom `CONFIG_MULTITHREAD=0`, libwebp `WEBP_USE_THREAD=OFF`. x264's source (`x264-source.mjs`): upstream pins code.videolan.org's archive of one x264 commit by the sha256 of its bytes. Since 2026-12-18 that server does not hand the archive to automated downloads (the build's own download got other bytes and stopped on the hash; Node's fetch gets 406), while GitHub's mirror `github.com/mirror/x264` gives the same archive byte for byte. The script fetches the archive (VideoLAN first, then the mirror) and puts it in the build's download folder (`.cache/convert-build/downloads/<sha256>`, which the build reads before downloading and checks against the recipe's hash), so the build never downloads x264 itself. Bytes with another hash are used only when they are git's archive of the pinned commit (git writes the commit id into every archive it makes, as the pax header `comment=`); `recipe/ffmpeg/requirements.config.ts` then gets their hash and URL. When no archive can be fetched and checked it warns and leaves the recipe as upstream pins it. Tests: `node --test tools/bloodconvert/x264-source.test.mjs` (needs git). Several files given to the FFmpeg handler are converted one by one (upstream joins every input into one output, made for picture sequences: several videos or sounds came out as one joined file and every input sat in one FFmpeg's memory at once, which crashed BloodConvert with big files); still pictures (PNG/JPEG) that become a video or an animation (GIF, APNG, WebP) are still joined as frames (`doConvert` edit, essential). The FFmpeg handler's isolation check and the "Multithreading" browser warning are removed; `mini-coi.js` (service worker for isolation) is removed from `index.html`. FFmpeg runs synchronously inside the converter's worker (no `PROXY_TO_PTHREAD`), so the page stays responsive and progress still arrives.
- **Bridge:** `bloodflow-bridge.js` (loaded after `/_sdk/bloodflow.js`): `<a download>` clicks on blob URLs → `files.saveAs`; `files.onOpen` → the documents become `File`s in the converter's file input (change event); `data-theme` from the BloodFlow palette, `bf-header` on headers. `bloodflow-theme.css` maps the converter's CSS variables (`--primary`, `--bg-*`, `--text-*`, `--border-*`) to `--bf-*`.
- **Widgets:** none. **Settings:** none. **Storage keys:** none (the converter's own settings stay in the frame).
- **Notes:** the module is about 150–250 MB (pandoc.wasm alone is 62 MB; the app accepts modules up to 200 MB zipped, 400 MB unpacked); clang (137 MB) is never included (GitHub takes no file of 100 MB or more). FFmpeg 5.1 on one core is slower than convert.to.it's FFmpeg 9 and lacks newer formats (VVC, animated WebP input); HEVC and AMR can be read but not written (x265 needs threads; the AMR encoders are Apache-2.0). The module is about 225 MB unpacked (797 files).
- **Tests:** Chromium (dev server): starts without cross-origin isolation, the format cache gives 96 handlers and 979 formats, FFmpeg 5.1 lists 335; WAV → MP3/FLAC/Ogg, PNG → MP4 (x264), PNG → WebM (libvpx), PNG → JPEG, WAV → AC-3 and WMA and MP4 → GIF (FFmpeg-only routes) all convert; no page errors. Real app (WebKitGTK through tauri-driver): installs from a library (2.0.0), starts without isolation with BloodFlow's theme (96 handlers, FFmpeg 335 formats), PNG → MP4 (x264) and WAV → MP3 convert in the frame.
- **Changelog:** 1.x was the picture converter, now BloodReEncoder (`bloodreencoder`). 2.0.0: the universal converter based on p2r3/convert, rebuilt automatically from upstream. 2.0.3 (upstream ba51ee9): several files at once are converted one by one through FFmpeg (they were joined into one file; big ones crashed it). Checked by applying the same change to the built 2.0.2 in Chromium: three MP4 → AVI gave three files (before: one joined AVI), peak memory 0.9 GB instead of 2.5 GB. Also Blood Media Multi Files (.bmmf): `patch-upstream.mjs` copies `tools/bloodconvert/bmmf/handler.ts` to `src/handlers/bmmf.ts` (registered last in `src/handlers/index.ts`), `bmmf/fflate.ts` (sets the `fflate` global from the converter's fflate before the scripts load) and `bmmf/lib/{ebml,xz,bmmf}.js` (copies of BloodExtractor's; keep them the same) to `src/handlers/bmmf/`; the handler converts `bmmf` ↔ `matroska` (`video/x-matroska`, FFmpeg's identifier), so the graph takes .bmmf to and from every format through Matroska, nothing decoded. Checked in Node with type stripping on the patched upstream: a rich MKV → .bmmf → MKV with every packet the same, several files one by one. Its first build stopped on x264's hash (VideoLAN's server no longer hands out the archive, see Patches), hence `x264-source.mjs`. Checked as published, in Chromium: the .bmmf chunk takes a rich MKV (H.264, AAC and Opus, SRT and ASS, a font, two chapters) to .bmmf and back with all 715 packets, the tracks, the font and the chapters the same, and two files at once to two .bmmf.

### BloodExtractor (`bloodextractor`)

- **Version:** 1.1.0 · **Needs app:** 1.2.1 · **Permissions:** `files` · **Branch:** `bloodextractor` · **Licence:** GPL-2.0-only · **Author:** GMWester
- **What it does:** takes files apart and puts them together. **Media** (FFmpeg 5.1 without threads, BloodReEncoder's build, in `js/ffmpeg-worker.js` reading inputs piece by piece): every stream with its language, title and flags (`Media.parse` of FFmpeg's log; Matroska attachments and chapters from `lib/ebml.js`), fonts and other attachments, cover pictures, chapters, tags; each part is taken out in the format chosen (`Media.choices(stream)`, `Media.extract`: as it is in a container or bare, or converted; subtitles as SRT/ASS/WebVTT/text, Blu-ray pictures as `.sup`; chapters as OGM text, Matroska XML, ffmetadata, a cue sheet or JSON (`Media.chaptersAs`); tags as JSON/text); several parts come as one .zip. **Archives** (`js/archive.js`, `Archive.open(reader, { name })` → `{ kind, count, entries | list(from, n), find(path), search(q, n), read(entry), info }`): ZIP (ZIP64; stored, deflate, LZMA through `lib/xz.js`, zstd through `lib/fzstd.js` (fzstd 0.1.1, MIT), xz; EPUB, Office, APK, JAR …), TAR (ustar, pax, GNU long names; .tar.gz, .tar.xz), single .gz/.xz, **ZIM** (openZIM: the header, MIME list, path pointer list, directory entries, clusters stored/zlib/xz/zstd and extended clusters, read by range; metadata `M/Title`, `M/Description` …; `search`: a path with its namespace as a prefix, else titles through `X/listing/titleOrdered/v1` or the header's title list (binary search; as typed, capitalised, spaces or underscores), names as path prefixes in C/A/I/-, and in libraries of up to 100,000 entries a substring scan). Entries out as files or a .zip with their folders (`Archive.zip`, streamed); ZIP/TAR packed again as TAR (`Archive.tar`, pax long names). **Put together** (the tray): tracks of any opened files with a name, language, flags (default, forced, commentary, for the hard of hearing, audio description, original) and delay, in order; attachments (fonts); chapters from one file; tags from the first track's file; the first video and sound marked default when none is; for .bmmf also the roles lyrics (subtitles) and music part (`stem`: vocals, instrumental, drums, bass, other). Outputs Matroska, MP4, WebM, QuickTime (`Media.merge(plan)`) or a .bmmf (`Make.bmmf`).
- **Blood Media Multi File (.bmmf):** BloodFlow's own container, described in `FORMAT-bmmf.md` on the branch (signature `89 42 4D 4D 46 0D 0A 1A`; chunks with a 16-byte header and a CRC-32: HEAD (JSON: tracks with Matroska codec ids and private data, roles, attachments placed relative to the end of the head, chapters, tags, bookmarks, the original Matroska elements), ATCH, PICT (poster), CLST (a deflated table of packets, then per-track streams, deflated when that saves 2 %), INDX, META, END). `lib/bmmf.js` (`BMMF`): `sniff`, `kindOf`, `Writer(head, opts)` (`start`, `cluster(packets)`, `finish(meta)`), `fromMatroska(reader, { roles, poster, clusterSeconds })`, `read` (by the index, or walking the chunks of an unfinished file), `attachment`, `poster`, `packets`, `matroskaLayout(reader, { skip })`, `view(layout, readSync)` (the Matroska stream FFmpeg and players read, built on demand), `matroskaView`, `verify` (every CRC), `rebuild` (a new file from what is readable). Readers refuse newer cluster layouts and packet flags and stop at unknown critical chunks. `lib/ebml.js` (`Matroska`): `read`, `packets`, `layout`, `write`. **Copies that must stay the same as BloodExtractor's:** `lib/ebml.js`, `lib/bmmf.js` on `bleedinggallery`, `bloodmedia`, `bloodreencoder`, and `tools/bloodconvert/bmmf/lib/` (with `xz.js`) on `main`. LZMA-packed parts (heads and attachments written where LZMA-JS is loaded) need `lib/lzma.js` or `lib/xz.js`; packet data is only ever deflated, so players read it in workers with fflate alone.
- **Lossless packing (`js/make.js`, `Make.bmmf({ engine, inputs, plan, infos, roles, trialSeconds, onStage, onProgress })`):** streams that are uncompressed or already lossless (`Media.packableVideo`/`packableAudio`) are tried on a sample with FFV1, lossless H.264 (x264 `-qp 0 -preset slower`) and lossless VP9 (pictures) or FLAC 12 with exact Rice parameters, WavPack 8 and TTA (sound); a candidate is used only when one MD5 of the whole decoded sample (pixels in the stream's pixel format, samples in its sample format) matches, it is smaller than the stream (compressed sources: tried on the exact copied sample) and the whole stream would take at most two minutes or its own length at the trial's speed; lossy streams are copied. The tracks are merged to Matroska and turned into a .bmmf.
- **Line up and what sticks out (1.1.0, `js/timing.js`, `js/lineup.js`):** the reference is the first video track in Put together (not a cover); sound and subtitle tracks have a start (`t.delay`, seconds from the video's beginning, negative = before it), a speed (`t.speed`) and `t.keepPitch`. `Timing.prepare(engine, items, { container, excess, chapters })` measures every stream from its last 10 s (`-copyts -sseof -10 … -c copy -f framecrc`: last pts + duration − the file's start), lays them out (`Timing.layout`: Keep moves everything, the video and its chapters (`Media.merge`'s `chaptersDelay`) included, later by the earliest negative start; Cut trims to the video, a track wholly outside it is left out with a line in the report) and makes pieces that start at 0 where a track needs cutting or a new speed: copied with `-ss`/`-t` on the output side (exact per packet; input seeks land on index points), or decoded with `-ss`/`-t` on the input side and `asetrate=<rate×speed>,aresample=<rate>` (or `atempo` to keep the pitch), encoded as FLAC (24-bit for lossless sources above 16 bits) in .bmmf/MKV, AAC 256k in MP4, ALAC in MOV, Opus 192k in WebM; picture subtitles with `-itsscale 1/speed`; text subtitles are written as SRT/ASS/WebVTT and re-timed as text (`Timing.retime`: every cue `start + shift + t/speed`, cut to the video). The merge then only places pieces with offsets ≥ 0 and never cuts on its output (an output `-ss`/`-t` shifted the video or dropped B-frame pictures). `#t-excess` (Parts past the video: Cut them / Keep them, `opts.excess`, default cut) shows when a video is in the list. The **Line up** panel (`LineUp.open({ engine, dialog, video, track })` → `{ start, speed, keepPitch }` or null): the video plays from the file itself when the web view shows its first frame within 4 s, else as a 12 s clip from the spot (`Timing.clipArgs`: H.264 baseline, or VP8 WebM where `canPlayType` has no H.264); the track is decoded once around the spot (45 s ahead, 15 s behind, 15 s of room to move it; `Timing.previewArgs` with the same speed filter, 48 kHz stereo WAV) and played through Web Audio at `Timing.bufferTime(t, { start, speed, from })`, checked every 0.25 s and restarted when 0.04 s out of step; moving within the room is instant, a new speed decodes again; subtitles are drawn over the picture (`Timing.cues`) and the video's own sound is the one heard. The bar shows the video's span, the track's span and what sticks out (hatched).
- **Videos hidden behind tiny pictures (1.1.0):** `js/repair-hidden.js`, the same file as BloodReEncoder's (keep them the same): when `RepairHidden.find` sees a picture at byte 0 with a video behind it, the file is opened from `RepairHidden.clean`'s Blob (every TS packet or MP4 box, exactly) and its card says so.
- **Files:** `index.html`, `js/app.js` (the interface; `window.__bloodextractor` for tests), `js/timing.js`, `js/lineup.js`, `js/repair-hidden.js`, `js/media.js`, `js/make.js`, `js/archive.js`, `js/engine.js`, `js/source.js`, `js/lazyfile.js`, `js/ffmpeg-worker.js` (BloodReEncoder's, plus `{ bmmf: layout, blob | url, size }` inputs), `lib/` (`fflate.js`, `lzma.js`, `fzstd.js`, `xz.js` (an XZ/LZMA/LZMA2 decoder written for the module), `ebml.js`, `bmmf.js`, `ffmpeg/`), `filetype-bmmf.svg`, `FORMAT-bmmf.md`, `wasm/README.md`, `THIRD_PARTY.md`.
- **File types:** `fileTypes`: `bmmf` (`application/x-bmmf`, role editor). `opens`: video, audio, archives, ZIM, subtitle and font files. The app declares `.bmmf` for macOS, iOS and Android from app 1.2.6 (`tauri.macos.conf.json`, `tauri.ios.conf.json`, `prepare-android.mjs` with `bloodflow-open-files 1.2.6`); Windows and Linux register it when the module is installed.
- **Widgets:** none. **Settings:** none. **Storage keys:** `options`: `{ format (the tray's output), chapters, tags (the formats last chosen), excess ('cut' | 'keep') }`.
- **Platform notes:** FFmpeg on one core in a module worker; big inputs are read in 1 MB pieces (`Source`), ZIM libraries by range. The .bmmf packing trials make long uncompressed recordings slow on phones; the speed rule keeps the whole packing near real time.
- **Tests:** `node --test 'tests/*.test.mjs'` (55 tests, Node 20+ with `ffmpeg`/`ffprobe`; ZIM tests need Python with `libzim` in `BLOODEX_PYTHON`): XZ/LZMA/LZMA2 (presets, checks, damaged data refused); ZIP (methods, ZIP64, names), TAR (pax, GNU, gz, xz), gzip, ZIM written by libzim (zstd, new namespaces, title lists, search) and one made from the specification (XZ, old namespaces); Matroska read/write packet for packet; .bmmf from a rich MKV (every packet, attachment, chapter and tag; the view read in small pieces; damage found; unfinished files; newer versions refused; stems and lyrics; attachments whatever the head's size; rebuild; LZMA parts through `lib/xz.js`); taking parts out and putting them together (names, languages, flags, delays, MP4); lossless packing (identical samples and pixels, already small streams kept, too slow packings skipped). Chromium: media, ZIP, TAR, ZIM (search by title), the tray to .bmmf and MKV, a .bmmf opened again, phone width; every result checked with ffmpeg.
- **Changelog:** 1.0.0: first release. 1.1.0: **Line up** for sound and subtitle tracks in Put together (a live preview against the video, start with nudges, speed 25 ↔ 23.976 and the other usual ones or your own, keep the pitch), **Parts past the video: Cut / Keep**, and videos hidden behind tiny pictures (streaming downloads) open with their real tracks. Checked in Chromium (an .mp4 played by the web view and a .bmmf through FFmpeg's clip: in step within 0.01 s while playing; Cut gives a 5.0 s file from 8 s of sound, Keep starts the video 2 s later with every frame).
