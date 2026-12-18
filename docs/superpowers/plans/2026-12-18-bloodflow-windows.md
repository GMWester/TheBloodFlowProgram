# BloodFlow Windows Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On Windows, macOS and Linux, files opened from outside BloodFlow while it runs get a BloodFlow window of their own (an idle window is reused), with a setting to keep the old single-window behaviour.

**Architecture:** The backend decides the target window when files arrive (`windows::choose`, pure and unit-tested), queues the files per window label, and creates `window-<n>` windows with the main window's builder. Each window reports whether it runs a module; windows follow each other's settings; launches and widget routes stay with the main window. The real app is checked end to end on Linux through tauri-driver.

**Tech Stack:** Tauri 2 (Rust), plain ES modules in `src/js`, `cargo test`, WebdriverIO + tauri-driver + WebKitWebDriver under Xvfb.

**Spec:** `docs/superpowers/specs/2026-12-18-bloodflow-windows-design.md`

## Global Constraints

- Desktop only (`#[cfg(desktop)]`); Android and iOS keep one window and today's behaviour.
- Only files from outside (single-instance arguments, macOS `RunEvent::Opened`) choose a window; "Open in…" (`bridge.js` → `openDocs`) is unchanged.
- New window labels: `window-<n>`; capability `src-tauri/capabilities/default.json` gets `"window-*"`.
- New window title: `<first file name> — The BloodFlow Program`; same size and data folder as the main window; 32 px below and right of the focused window.
- Setting: `settings.files.newWindow` (missing = true). Settings › Files: "Open files from other apps in a new window".
- Release as app 1.2.7 (`tauri.conf.json`, `Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json`, `.github/release-notes.md`) only after the user says so.

## Review Focus

- Two files opened at once (one double-click on a selection): one new window with both, not two windows (Task 1: two files in one launch → one window).
- The main window closed while another window stays open, then a file opened: it goes to an idle window or a new one, never lost (Task 1: close main, open a file).
- A window reloaded (F5) right after it received files gets them again; another window never does (Task 2: `recent` per window test).
- Settings changed in one window and then another setting changed in a second window: both survive (Task 1's e2e, Task 4's code).
- A second launch without files or with `--module` still shows the main window (existing e2e checks keep passing).

---

### Task 1: End to end on Linux (the real app) — the failing test for the whole feature

**Files:** Create `tests/e2e/windows-e2e.mjs`, `tests/e2e/fixtures/registry.json`, `tests/e2e/fixtures/bloodtestfiles/{manifest.json,index.html,icon.svg,LICENSE}` (a module that opens `.bftest` files and lists the names it got); Modify `tests/e2e/run-linux.sh` (run `windows-e2e.mjs` after `linux-e2e.mjs` when `BLOODFLOW_E2E_WINDOWS=1`), `tests/e2e/README.md`.

- [ ] **Step 1: Write the test** (WebdriverIO, `getWindowHandles`, second launches with `spawn(APP, [file])`):
  - main at Home, `a.bftest` opened → `#/run/bloodtestfiles` in main, 1 window;
  - `b.bftest` → 2 windows, the new one titled `b.bftest — The BloodFlow Program`, its module lists `b.bftest`, main still lists `a.bftest`;
  - window 2 goes Home, `c.bftest` → still 2 windows, window 2 lists `c.bftest`;
  - `d.bftest` and `e.bftest` in one launch → 3 windows, the new one lists both;
  - setting off in main → `f.bftest` → still 3 windows, main lists `f.bftest`;
  - close main, setting on, `g.bftest` → it opens (in an idle window or a new one), the app still runs.
  - after the setting is changed in one window, another window's Settings shows it, and a theme change made then in that other window keeps the first change in `settings.json`.
- [ ] **Step 2:** Run against today's build — FAIL (no second window, no setting).
- [ ] **Step 3:** Commit `E2E: windows for files opened from outside (failing until the app has them)`.
- [ ] **Step 4:** After Tasks 2–4: `BLOODFLOW_E2E_WINDOWS=1 bash tests/e2e/run-linux.sh` — every check PASS, including the existing 24.

### Task 2: Window choice and per-window file queues (Rust)

**Files:**
- Create: `src-tauri/src/windows.rs`
- Modify: `src-tauri/src/lib.rs` (mod, managed `WindowsState`, `window_busy` in `generate_handler!`, `window_builder` shared with `ensure_main_window`, window events), `src-tauri/src/docs.rs` (`DocStore` per label, `doc_take_opened(window, …)`, `open_from_os` targets), `src-tauri/capabilities/default.json`

**Interfaces:**
- Produces:
  - `pub enum Target { Main, Existing(String), New }` (derive `Debug, PartialEq`)
  - `pub fn choose(open: &[(String, bool)], new_windows: bool) -> Target` — `open` = BloodFlow windows (`main`, `window-*`) as `(label, busy)`, focused first. `!new_windows` or no window → `Main`; first idle → `Existing(label)`; else `New`.
  - `#[derive(Default)] pub struct WindowsState { busy: Mutex<HashMap<String, bool>>, next: AtomicU32 }`; `#[tauri::command] pub fn window_busy(window: tauri::WebviewWindow, state: State<'_, WindowsState>, busy: bool)`.
  - `pub fn target_for_files<R: Runtime>(app: &AppHandle<R>) -> Target` (reads `files.newWindow` from the settings file; a window not yet reported counts busy, except `main`).
  - `pub fn new_label<R: Runtime>(app: &AppHandle<R>) -> String` and `pub fn open_window<R: Runtime>(app: &AppHandle<R>, label: &str, title: &str) -> tauri::Result<WebviewWindow<R>>`.
  - `DocStore::queue_opened(&self, window: &str, info: DocInfo)`, `DocStore::take_opened(&self, window: &str, page: &str) -> Vec<DocInfo>` (the 30 s "page reloaded" memory per window); command `doc_take_opened(window: tauri::WebviewWindow, store, page)`.

- [ ] **Step 1: Write the failing tests** (`windows.rs` `mod tests`, `docs.rs` `mod tests`)

```rust
#[test] fn files_go_to_an_idle_window_or_a_new_one() {
    let w = |l: &str, b: bool| (l.to_string(), b);
    assert_eq!(choose(&[], true), Target::Main);
    assert_eq!(choose(&[w("main", false)], true), Target::Existing("main".into()));
    assert_eq!(choose(&[w("main", true)], true), Target::New);
    assert_eq!(choose(&[w("window-2", true), w("main", false)], true), Target::Existing("main".into()));
    assert_eq!(choose(&[w("main", true)], false), Target::Main);
}
#[test] fn each_window_takes_only_its_own_files() {
    let s = DocStore::default();
    s.queue_opened("window-1", info("a.txt"));
    assert!(s.take_opened("main", "p1").is_empty());
    assert_eq!(names(s.take_opened("window-1", "p2")), ["a.txt"]);
    // a reload of the same window gets them again; another window never does
    assert_eq!(names(s.take_opened("window-1", "p3")), ["a.txt"]);
    assert!(s.take_opened("window-2", "p4").is_empty());
}
```
- [ ] **Step 2:** `cargo test --manifest-path src-tauri/Cargo.toml windows docs::tests::each_window` — FAIL (not defined).
- [ ] **Step 3:** Implement the interfaces; `open_from_os` on desktop: `target_for_files` → label (`main` / existing / `new_label`), queue under it, then `emit_to(label, "docs-opened")` + show/unminimize/focus, or `open_window` for `New` (title from the first file). Mobile: label `main` as before. Window `Destroyed` events drop the label from `WindowsState`.
- [ ] **Step 4:** Same command — PASS; whole `cargo test` — PASS; `cargo clippy` clean of new warnings.
- [ ] **Step 5:** Commit `App: files opened from outside go to an idle window or a new one`.

### Task 3: Launches and widget routes stay with the main window

**Files:** Modify `src-tauri/src/launch.rs` (`take_launch_module(window, …)`), `src-tauri/src/widgets.rs` (`take_pending_route(window, …)`, `emit_to("main", "navigate", …)`), `launch.rs` `request_open` (`emit_to("main", …)`).

**Interfaces:** Produces: `take_launch_module` and `take_pending_route` return `None` to any window whose label is not `main` (desktop).

- [ ] **Step 1: Write the failing test** (`launch.rs` tests): `fn only_the_main_window_takes_a_launch()` over a pure helper `pub fn for_window(label: &str, slot: &Mutex<Option<String>>) -> Option<String>` — `for_window("window-1", &slot)` is `None` and leaves the slot; `for_window("main", &slot)` takes it.
- [ ] **Step 2:** `cargo test … only_the_main_window` — FAIL.
- [ ] **Step 3:** Implement `for_window` and use it in both commands.
- [ ] **Step 4:** PASS; whole `cargo test`.
- [ ] **Step 5:** Commit `App: module launches and widget routes go to the main window only`.

### Task 4: Windows report, follow settings, and the setting

**Files:** Modify `src/js/app.js` (report `window_busy` at boot and on every `hashchange`; on window `focus` refresh installed modules), `src/js/state.js` (`adoptSettings(saved)`; `saveSettings` remembers what it sent; a `settings-changed` that is not this window's own save replaces `state.settings` and notifies, without saving), `src/js/views/settings.js` (toggle in Files, desktop only), `src/js/state.js` defaults `files.newWindow: true`.

**Interfaces:** Consumes Task 2's `window_busy` command. Produces `adoptSettings(saved)` in `state.js`.

- [ ] **Step 1:** The Task 1 checks for the setting and for settings across windows are this task's failing tests (they fail now).
- [ ] **Step 2:** Implement.
- [ ] **Step 3:** Run Task 1's e2e — those checks PASS.
- [ ] **Step 5:** Commit `App: windows report what they show and follow each other's settings; the new-window setting`.

### Task 5: Version, notes, guide — then ask

**Files:** version 1.2.7 in the six files of Global Constraints; `.github/release-notes.md` (What's new in 1.2.7); `AI_GUIDE.md` (the app's file-opening section and the Settings list).

- [ ] **Step 1:** `cargo test`, `node --check` over `src`, the e2e run — all pass.
- [ ] **Step 2:** Commit on the working branch; push it; let CI and Platform check run on it.
- [ ] **Step 3:** Ask the user before pushing to `main` (that releases 1.2.7 to everyone).
