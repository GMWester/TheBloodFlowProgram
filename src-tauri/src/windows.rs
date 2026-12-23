//! BloodFlow's windows on computers: files opened from outside while BloodFlow runs get a window of
//! their own (labelled `window-<n>`), unless a window is idle (no module running) or the user keeps
//! them in the same window (Settings › Files).

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime, State, WebviewWindow};

/// Where files from outside go.
#[derive(Debug, PartialEq)]
pub enum Target {
    /// The main window (made if it is closed): the first files, or the user keeps one window.
    Main,
    /// A window that is idle (BloodFlow's own pages, no module running).
    Existing(String),
    /// A window of their own.
    New,
}

/// `open`: BloodFlow's windows, the one in front first, with whether each runs a module.
pub fn choose(open: &[(String, bool)], new_windows: bool) -> Target {
    if !new_windows || open.is_empty() {
        return Target::Main;
    }
    match open.iter().find(|(_, busy)| !busy) {
        Some((label, _)) => Target::Existing(label.clone()),
        None => Target::New,
    }
}

/// Which windows run a module, as they report it; numbers for new windows.
#[derive(Default)]
pub struct WindowsState {
    busy: Mutex<HashMap<String, bool>>,
    next: AtomicU32,
}

/// A window says whether it runs a module (busy) or shows BloodFlow's own pages (idle).
#[tauri::command]
pub fn window_busy<R: Runtime>(window: WebviewWindow<R>, state: State<'_, WindowsState>, busy: bool) {
    if let Ok(mut m) = state.busy.lock() {
        m.insert(window.label().to_string(), busy);
    }
}

/// The app's own windows (not desktop widgets).
pub fn is_app_window(label: &str) -> bool {
    label == "main" || label.starts_with("window-")
}

/// A window closed: forget it.
pub fn closed<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(s) = app.try_state::<WindowsState>() {
        if let Ok(mut m) = s.busy.lock() {
            m.remove(label);
        }
    }
    #[cfg(desktop)]
    crate::java::window_closed(app, label);
}

/// The window files from outside go to now (a window not heard from yet counts as busy, except main).
#[cfg(desktop)]
pub fn target_for_files<R: Runtime>(app: &AppHandle<R>) -> Target {
    let busy = app.state::<WindowsState>().busy.lock().map(|m| m.clone()).unwrap_or_default();
    let mut open: Vec<(String, bool, bool)> = app
        .webview_windows()
        .into_iter()
        .filter(|(l, _)| is_app_window(l))
        .map(|(l, w)| {
            let b = busy.get(&l).copied().unwrap_or(l != "main");
            let front = w.is_focused().unwrap_or(false);
            (l, b, front)
        })
        .collect();
    // the window in front first, then the main window, then the others in order
    open.sort_by(|a, b| (!a.2, a.0 != "main", &a.0).cmp(&(!b.2, b.0 != "main", &b.0)));
    let list: Vec<(String, bool)> = open.into_iter().map(|(l, b, _)| (l, b)).collect();
    choose(&list, new_windows_setting(app))
}

/// Settings › Files: "Open files from other apps in a new window" (on unless switched off).
#[cfg(desktop)]
fn new_windows_setting<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Some(state) = app.try_state::<crate::AppState>() else { return true };
    std::fs::read(state.paths.settings_file())
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .and_then(|v| v.get("files").and_then(|f| f.get("newWindow")).and_then(|x| x.as_bool()))
        .unwrap_or(true)
}

/// A free label for a new window; the window counts as busy (it opens a module straight away).
pub fn new_label<R: Runtime>(app: &AppHandle<R>) -> String {
    let state = app.state::<WindowsState>();
    loop {
        let label = format!("window-{}", state.next.fetch_add(1, Ordering::Relaxed) + 2);
        if app.get_webview_window(&label).is_none() {
            if let Ok(mut m) = state.busy.lock() {
                m.insert(label.clone(), true);
            }
            return label;
        }
    }
}

/// A new BloodFlow window, a little below and right of the window in front.
#[cfg(desktop)]
pub fn open_window<R: Runtime>(app: &AppHandle<R>, label: &str, title: &str) -> tauri::Result<WebviewWindow<R>> {
    let near = app
        .webview_windows()
        .into_iter()
        .filter(|(l, _)| is_app_window(l))
        .map(|(_, w)| w)
        .find(|w| w.is_focused().unwrap_or(false))
        .or_else(|| app.get_webview_window("main"));
    let mut builder = crate::window_builder(app, label).title(title);
    match near.and_then(|w| Some((w.outer_position().ok()?, w.scale_factor().ok()?))) {
        Some((pos, scale)) => {
            let p = pos.to_logical::<f64>(scale);
            builder = builder.position(p.x + 32.0, p.y + 32.0);
        }
        None => builder = builder.center(),
    }
    let window = builder.build()?;
    crate::after_build(&window);
    Ok(window)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_go_to_an_idle_window_or_a_new_one() {
        let w = |l: &str, b: bool| (l.to_string(), b);
        assert_eq!(choose(&[], true), Target::Main);
        assert_eq!(choose(&[w("main", false)], true), Target::Existing("main".into()));
        assert_eq!(choose(&[w("main", true)], true), Target::New);
        assert_eq!(choose(&[w("window-2", true), w("main", false)], true), Target::Existing("main".into()));
        assert_eq!(choose(&[w("main", true)], false), Target::Main);
    }
}
