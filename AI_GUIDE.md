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

1. **Name**: the display `name` must contain "Blood" or "Bleed", for example BloodNotes, Bloodstream Radio or Bleeding Edge News. The validator enforces this.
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
  "permissions": [],                  // reserved for future use; keep []
  "platforms": ["all"],               // must stay "all" (rule 6)
  "widgets": [ /* see §6 */ ],
  "settings": [ /* see §7 */ ]
}
```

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

The module runs in a sandboxed iframe (`allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-pointer-lock`) on a different origin than the app. It has **no** access to Tauri APIs; everything goes through the SDK message bridge. Clipboard, fullscreen, autoplay, microphone, camera and geolocation are delegated with `allow=`, and the OS may still ask the user.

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
| `BloodFlow.openUrl(url)` | Opens `http(s)://` or `mailto:` links in the system browser. |
| `BloodFlow.close()` | Back to the module list. |
| `BloodFlow.app()` | `{ version, platform, arch, mobile, portable }` |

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
| **Home-screen widgets** | Android | a native Android widget drawn from `native.android.type`. Types: `clock` (live time and date, no updates needed); `text` (title, value, subtitle from `BloodFlow.widgets.update`); `countdown` (like `text`, with a live countdown to `endsAt`, a time in milliseconds since 1970). |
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

- UI-only work can also run in a normal browser: serve the repo root and open `src/index.html`. `src/js/api.js` mocks the backend; mock data lives in `dev/registry.json` + `dev/modules/<id>/`, which are not committed.
- **Release**:
  1. Bump the version in **all three** places: `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json`.
  2. Push to `main`. `.github/workflows/release.yml` builds every platform and publishes `v<version>` as the latest GitHub release.
  3. The release includes installers, portable packages, the Android APK/AAB, the iOS IPA, and `latest.json` for the desktop auto-updater.
- **Updates**:
  - Windows, macOS and AppImage install updates in-app; the Tauri updater checks signatures with the public key in `tauri.conf.json`.
  - Android downloads the new APK. It installs over the old one because every release is signed with the same keystore.
  - Portable copies and `.deb`/`.rpm` installs link to the matching download.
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
  - Folder contents: `modules/`, `module-data/`, `settings.json`, `shortcuts.json`, `desktop-widgets.json` and `cache/`.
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
- **Branch:** `bloodcalc`; **version:** 1.0.0; **licence:** GPL-2.0-only; **author:** GMWester
- **What it does:** A calculator with `+ − × ÷ ^ %`, brackets, `√`, `pi`, `e`, `ans` and implied multiplication (`2(3)`, `2pi`). It does not use `eval`.
  - Percent rules: `50+10%` = 55, `200*10%` = 20.
  - Keyboard support.
  - The history list is tappable to reuse results.
- **Files:** `index.html`, `calc.js` (parser/formatter, `window.BloodCalc.evaluate(src, ans)` / `.format(v, { decimals, separator })`), `app.js`, `style.css`, `widget-calc.html`
- **Widgets:** `quick`: "Quick calc" (wide; Android `text`). A one-line calculator that adds results to history; the Android widget shows the last result.
- **Settings:**
  - `decimals` (number 0–15, default 10): maximum decimal places shown
  - `separator` (toggle, default false): group thousands with commas
  - `keepHistory` (toggle, default true)
- **Storage keys:**
  - `history`: array of `{ e: expression, v: number }`, newest first, max 100
  - `ans`: last result
- **Platform notes:** none
- **Changelog:** 1.0.0: first release.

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
