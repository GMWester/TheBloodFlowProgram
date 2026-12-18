# BloodFlow app: a window for each file opened from outside (design)

Approved 2026-12-18 ("Computers only", "Outside files only"). App change: release 1.2.7.

## Intent

On computers BloodFlow is one window. A file opened while it runs (double-clicked in the file
manager, "Open with", Finder) brings that window forward and switches it to the file's module, so
whatever it showed is replaced. The user wants such a file in a window of its own, so several things
stay open side by side (a video in one window, BloodExtractor in another).

## Goals

- Windows, macOS and Linux: files opened from outside BloodFlow while it is running (one file, or
  several opened together) open in a new BloodFlow window showing the module that opens them. Its title
  names the file ("Episode 1.mp4 — The BloodFlow Program").
- A window that is idle (BloodFlow's own pages: Home, Library, Settings; no module running) is used
  instead of a new one. The file that starts BloodFlow uses its first window.
- Every window is a full BloodFlow. Closing one closes only it; BloodFlow quits after the last one
  (desktop widgets keep it running, as now).
- New windows open a little below and right of the last one, at the same size.
- Settings › Files: **Open files from other apps in a new window** (on by default; off = the same window, as before).

## Non-goals

- Phones and tablets (Android, iOS): unchanged.
- "Open in…" from one module to another: keeps switching the current window.
- A "New window" command or shortcut (could come later).
- Module shortcuts and desktop widgets: still open in the main window.

## Anti-goals

- A file going to the wrong window, or opening twice, or not at all.
- Windows overwriting each other's settings.

## Constraints

- Tauri 2: a window needs a capability grant by label; portable Windows/Linux builds give windows the
  main window's data folder.
- A new app version must be released for this to reach users (1.2.7).

## Approaches

- Which openings get a window: every opening, also "Open in…" (the gallery stays where it was, more
  windows) or only files from outside — **the user picked outside only**.
- Always a new window, or reuse an idle one — reusing an idle window was in the design the user accepted.

## The builder's calls

- New windows are labelled `window-<n>`; each window has its own queue of opened files, and the
  "a reloaded window gets its files again" memory is per window (a new window must not get another
  window's files).
- Each window tells the backend whether it is running a module (busy) or idle.
- Settings saved in one window reach the others (they had only one window to keep in step); the list
  of installed modules is refreshed when a window gets focus.
- Module launches (shortcuts) and desktop widget navigation are taken by the main window only (any
  window that asked first took them).
