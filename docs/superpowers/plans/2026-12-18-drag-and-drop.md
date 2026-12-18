# Drag and Drop onto Modules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Files dropped from the file manager onto a BloodFlow window open in the module on screen (or, when it cannot open them, the way a double-click opens them).

**Architecture:** The backend turns the window's drag events into BloodFlow's own `files-drag` event for that window, with documents made from the system's paths on a drop. The shell shows a frame while files are over the window and routes dropped documents: to the module on screen through the existing `files.onOpen` delivery, to other windows through the same targeting as files opened from outside, or as a double-click on BloodFlow's own pages.

**Tech Stack:** Tauri 2.13 (Rust), the shell's plain ES modules, node:test for pure rules, Playwright for the frame.

**Spec:** `docs/superpowers/specs/2026-12-18-drag-and-drop-design.md`

## Global Constraints
- Computers only (Windows, macOS, Linux): backend code under `#[cfg(desktop)]`; phones unchanged.
- `files-drag` goes only to the window the files are over; the shell listens on its own window only (a listener for any target gets every window's events).
- Documents are made in the backend from the paths the system gave; no command takes a path from the page.
- Dropped files become writable documents, as files opened from outside.
- Folders are not opened; a message asks for the files inside.
- Frame wording (exact): "Drop to open in BloodExtractor"; "BleedingGallery cannot open pack.zip: drop to open it with BloodExtractor"; "No installed module opens these files"; folders: "Folders are not opened: drop the files inside them".
- App version stays 1.2.8 (not released yet).

## Review Focus
1. A drag that carries no files (text or a picture dragged inside a module) shows no frame and opens nothing. Test: Task 2, `nothing to drop`.
2. Files dragged over and taken away again: the frame goes. Test: Task 2 browser check (enter, then leave).
3. Hundreds of files dropped at once: one routing, one message, a short frame text. Test: Task 2, `many files`.
4. A file without an extension, or of an unknown type, dropped on a module that opens any file (`*/*`): that module takes it. Test: Task 2 browser check with a `*/*` module and `README`.
5. Two windows: a drop on one never opens files in the other. Checked by reading the code (emit to the label, listen on the own window); no automatic test can drive two native windows here.

---

### Task 1: The backend: drag events become `files-drag` for that window

**Files:**
- Create: `src-tauri/src/drop.rs`
- Modify: `src-tauri/src/lib.rs` (`mod drop;`, the desktop `on_window_event`, register `docs::doc_open_in_window`)
- Modify: `src-tauri/src/docs.rs` (the window targeting of `open_from_os` as its own function; the new command)

**Interfaces:**
- Produces (Rust):
  - `drop::DragFile { name: String, mime: String, kind: String, folder: bool }` (serde, camelCase).
  - `drop::drag_files(paths: &[PathBuf]) -> Vec<DragFile>`: names and kinds only (`mime::for_name`, `mime::kind_of`; folders get `folder: true`, an empty mime and kind `"folder"`); nothing is opened.
  - `drop::dropped(paths: &[PathBuf]) -> (Vec<DocEntry>, usize)`: a writable document per existing file, the folders counted, missing paths skipped.
  - `drop::on_drag<R: Runtime>(window: &tauri::Window<R>, event: &tauri::DragDropEvent)`: for app windows (`windows::is_app_window`) emits `files-drag` to `window.label()`:
    `{ state: "enter", files }`, `{ state: "leave" }`, `{ state: "drop", docs: [DocInfo], folders }`; `Over` is ignored.
  - `docs::route_opened<R: Runtime>(app: &AppHandle<R>, infos: Vec<DocInfo>)`: what `open_from_os` does after making documents (an idle window or a new one, or main when the user keeps one window; queue and tell that window).
  - Command `docs::doc_open_in_window(tokens: Vec<String>) -> usize`: the documents of those tokens through `route_opened`; unknown tokens skipped; returns how many.

- [ ] **Step 1: Write the failing tests** (in `drop.rs`, `#[cfg(test)]`):
  - `dropped_files_become_documents_and_folders_are_counted`: a temp folder with `a.txt`, `b.mkv` and `sub/`, plus a missing path → 2 entries named `a.txt`, `b.mkv`, both `writable`, not `folder`; folders `1`.
  - `drag_files_say_what_is_dragged`: `clip.mkv` → kind `mime::kind_of("clip.mkv")`, mime `mime::for_name("clip.mkv")`, not folder; a folder → `folder: true`, kind `"folder"`.
- [ ] **Step 2: Run** `cargo test --lib drop` (in `src-tauri`). Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `drop.rs`, `route_opened` (moved, behaviour unchanged), `doc_open_in_window`, and the hook in `lib.rs` (`if let tauri::WindowEvent::DragDrop(e) = event { drop::on_drag(window, e) }`).
- [ ] **Step 4: Run** `cargo test --lib` → all pass (the 28 before, plus 2).
- [ ] **Step 5: Commit** "Drag and drop: the window's drag events become files-drag for that window".

### Task 2: The shell: a frame while files are over the window, and where dropped files go

**Files:**
- Create: `src/js/drop-rules.js` (pure: no imports), `src/js/drop.js`
- Modify: `src/js/api.js` (`listenHere`), `src/js/views/runner.js` (`runningId`), `src/js/app.js` (`initDrop` after `initDocs`), `src/css/app.css` (`.drop-veil`), `src/sdk/bloodflow.js` (the `files.onOpen` comment), `.github/release-notes.md` (1.2.8: drag and drop)
- Test: `tests/unit/drop-rules.test.mjs` (node:test), a Playwright check of the shell page in a browser (mock backend)

**Interfaces:**
- Consumes: Task 1's `files-drag` payloads and `doc_open_in_window`.
- Produces:
  - `planDrop(items, { current, opens, best }) -> null | { take, elsewhere, none, folders, title, detail, refuse }`
    - `items`: `[{ name, mime, kind, folder }]` (DragFile or DocInfo); `current`: `{ id, name }` or null; `opens(item, id) -> bool`; `best(item) -> { id, name } | null`.
    - null when nothing is dragged (no items).
    - With a module on screen: `take` what it opens, `elsewhere` what another module opens, `none` the rest. With none on screen: `take` is empty and `elsewhere` holds every file another module opens (opened in this window).
  - `listenHere(event, handler) -> unlisten` (the current webview window's own events; a no-op outside the app).
  - `runningId() -> string | null` (the module on screen in this window).
  - `initDrop() -> Promise` (listens, keeps the frame, routes drops); outside the app it sets `window.__bfDrop = onDrag` for the browser check.

- [ ] **Step 1: Write the failing tests** (`tests/unit/drop-rules.test.mjs`):
  - `the module on screen takes what it opens`: current BloodExtractor opens `a.mkv` and `b.zip` → take 2; title "Drop to open in BloodExtractor".
  - `what it cannot open goes to the module that does`: current BleedingGallery opens `a.png`, not `pack.zip`; best(`pack.zip`) BloodExtractor → take [a.png], elsewhere [pack.zip]; detail includes "BleedingGallery cannot open pack.zip: drop to open it with BloodExtractor".
  - `nothing opens it`: no module opens `x.qqq` → none [x.qqq], refuse true, title "No installed module opens these files".
  - `on BloodFlow's own pages files open as a double-click opens them`: current null, best BloodExtractor for both → elsewhere 2, title "Drop to open with BloodExtractor".
  - `folders are counted, not opened`: a folder and a file → folders 1, the folder in no list, detail includes "Folders are not opened: drop the files inside them".
  - `nothing to drop`: no items → null.
  - `many files`: 300 files the module opens → take 300, title "Drop to open 300 files in BloodExtractor".
- [ ] **Step 2: Run** `node --test tests/unit/`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `drop-rules.js`, then `drop.js`:
  - The frame: a fixed `.drop-veil` over the window (pointer events off, above toasts), a card with the title and detail; `refuse` draws it in the danger colour.
  - Enter: `planDrop(files)` with `current` from `runningId()` and the installed module's name; `opens(i, id)` = `handlersFor(i, 'editor')` includes the module; `best(i)` = `handlersFor(i, 'viewer')[0]`.
  - Leave: the frame goes.
  - Drop: the frame goes; `take` → `openDocs(take, { module: current.id, role: 'editor' })`; `elsewhere` with a module on screen → `doc_open_in_window` with their tokens, without one → `openDocs(elsewhere)`; `none` → the "No installed module opens" message (as `openDocs` says it); folders → their message.
- [ ] **Step 4: Run** `node --test tests/unit/` → PASS. Browser check (shell served from `src/`, mock modules seeded in `localStorage`: one `*/*` editor, one image viewer):
  - enter with `a.png`, `pack.zip` over the image viewer → the frame shows both lines;
  - leave → no frame;
  - enter with `README` (application/octet-stream) over the `*/*` module → "Drop to open in …";
  - an enter without files → no frame;
  - no page errors; a screenshot of the frame.
- [ ] **Step 5: Commit** "Drag and drop: files dropped on a window open in the module on screen".

### Task 3: BloodExtractor opens any file

**Files:**
- Modify: `/home/user/bloodextractor/manifest.json` (`opens.mime` adds `*/*`)

- [ ] **Step 1:** Add `*/*` to `opens.mime` (it cuts any file into parts); run `node scripts/validate-module.mjs /home/user/bloodextractor` → "OK: BloodExtractor 1.2.0".
- [ ] **Step 2: Commit** in the module: "BloodExtractor: opens any file (drag and drop, Open with)".
