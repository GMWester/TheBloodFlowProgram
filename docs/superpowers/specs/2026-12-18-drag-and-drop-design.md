# Drag and drop onto modules (design)

The user: "make it so all modules that accept files can accept drag n drop". Approved as proposed
("Build drag-drop"). A small project: one app change (app 1.2.8, with folder saving), no module
changes apart from one manifest line.

## Why
Files dragged from the file manager onto a BloodFlow window should open in the module on screen,
as they do in other desktop apps, instead of going through Add files each time.

## How it works today
- Inside the app no module receives dropped files. Tauri's own drop handling is on (the default):
  the window takes every drop, raises its drag events, and the page never sees the files. The
  drop areas in BloodExtractor, BloodReEncoder and BloodGraphics work only in a plain browser.
- Six modules take files: BleedingGallery, BloodConvert, BloodExtractor, BloodGraphics, BloodMedia,
  BloodReEncoder. All of them take files opened with BloodFlow (double-click, Open with) through
  `files.onOpen`, fed by the shell's `deliver` (src/js/docs.js) and `deliverDocs` (bridge.js).

## Approaches
- **The app hands drops on (chosen).** The app turns dropped files into documents and gives them
  to the module on screen through `files.onOpen`. Every module that opens files gets drag and drop
  at once, future ones too; files arrive as real documents (read from disk, saved back over).
- **Each module catches drops itself.** It would need the app's drop handling switched off; files
  would arrive as copies in memory with no place on disk (nothing saved back over them), and every
  module would need its own drop code.

## Design
- **Computers only** (Windows, macOS, Linux). Phones and tablets do not hand drops to the app
  this way; nothing changes there.
- **Backend** (desktop windows, `src-tauri`): on the window's drag events, BloodFlow's own event
  `files-drag` goes to that window only:
  - `{ state: 'enter', files: [{ name, mime, kind, folder }] }` (from the paths' names; nothing
    is opened),
  - `{ state: 'leave' }`,
  - `{ state: 'drop', docs: [doc], folders: n }`: documents for the dropped files (writable, as
    files opened from outside), made from the paths the system gave. No command takes a path from
    the page.
- **The shell** listens for `files-drag` on its own window only (a listener for any target would
  also get the other windows' drops).
  - While files are over the window, a frame says what a drop does: "Drop to open in
    BloodExtractor"; "BleedingGallery cannot open pack.zip: drop to open it with BloodExtractor";
    "No installed module opens these files"; folders get a line of their own.
  - On a drop, the module on screen gets the files it opens (the same rules as Open with,
    `handlersFor`), the way files opened with BloodFlow reach it.
  - The files it cannot open are opened as a double-click opens them: with the module that opens
    them, in a window of their own unless one is idle (or the main window, when the user keeps one
    window). A new backend command does this with the documents' tokens, using the same targeting
    as files from outside.
  - Dropped on BloodFlow's own pages (home, library, settings): opened as a double-click opens
    them, in this window.
  - Files no installed module opens: a message, nothing else.
- **Folders** are not opened: a message asks for the files inside (a possible later addition: a
  dropped folder brings its files).
- **BloodExtractor 1.2.0** opens `*/*` in its manifest (it cuts any file into parts), so any file
  dropped on it is its own.
- **SDK** documentation: `files.onOpen` also gets files dropped on the module (computers, app
  1.2.8+). The guide on main says the same.

## Non-goals
Folders; where in the module a file was dropped; dragging files out of BloodFlow; phones and
tablets.

## Left to the builder
Names of the backend command and the frame's look (house style); the exact wording beyond the
examples; how the page decides "the module on screen" (the router already knows).
