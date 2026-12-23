//! Opening a module directly: `bloodflow --module <id>`, `bloodflow://module/<id>`,
//! or an Android home-screen shortcut.

use crate::{modules::valid_id, AppState};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};


pub fn module_from_args<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let args: Vec<String> = args.into_iter().map(|s| s.as_ref().to_string()).collect();
    for (i, arg) in args.iter().enumerate() {
        let found = if arg == "--module" {
            args.get(i + 1).cloned()
        } else if let Some(v) = arg.strip_prefix("--module=") {
            Some(v.to_string())
        } else {
            module_from_url(arg)
        };
        if let Some(id) = found.filter(|id| valid_id(id)) {
            return Some(id);
        }
    }
    None
}

pub fn module_from_url(url: &str) -> Option<String> {
    url.strip_prefix("bloodflow://module/")
        .map(|rest| rest.split(['/', '?', '#']).next().unwrap_or("").to_string())
        .filter(|id| valid_id(id))
}

/// What comes in while BloodFlow is still starting: kept until `open`, handled at once after it.
pub struct Waiting<T>(std::sync::Mutex<(bool, Vec<T>)>);

impl<T> Default for Waiting<T> {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg_attr(mobile, allow(dead_code))]
impl<T> Waiting<T> {
    pub const fn new() -> Self {
        Self(std::sync::Mutex::new((false, Vec::new())))
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, (bool, Vec<T>)> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The item back when it can be handled now; `None` when it waits.
    pub fn offer(&self, item: T) -> Option<T> {
        let mut w = self.lock();
        if w.0 {
            return Some(item);
        }
        w.1.push(item);
        None
    }

    /// Whether something waits.
    pub fn any(&self) -> bool {
        !self.lock().1.is_empty()
    }

    /// The app is ready: everything that waited, in order.
    pub fn open(&self) -> Vec<T> {
        let mut w = self.lock();
        w.0 = true;
        std::mem::take(&mut w.1)
    }
}

/// Remember a module to open and tell the UI (used when the app is already running).
pub fn request_open<R: Runtime>(app: &AppHandle<R>, id: String) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut slot) = state.launch.lock() {
            *slot = Some(id.clone());
        }
    }
    let _ = app.emit_to("main", "launch-module", id);
    if let Ok(window) = crate::ensure_main_window(app) {
        #[cfg(desktop)]
        {
            let _ = window.unminimize();
            let _ = window.show();
        }
        let _ = window.set_focus();
    }
}

/// A launch or route the backend set aside for the main window (it brings that window forward):
/// other windows get nothing, so they do not all jump to it.
pub fn for_window(label: &str, slot: &std::sync::Mutex<Option<String>>) -> Option<String> {
    if label != "main" {
        return None;
    }
    slot.lock().ok().and_then(|mut s| s.take())
}

/// The module the app was asked to open, if any, for the main window. Cleared once read.
#[tauri::command]
pub fn take_launch_module<R: Runtime>(app: AppHandle<R>, window: tauri::WebviewWindow<R>, state: State<'_, AppState>) -> Option<String> {
    if window.label() != "main" {
        return None;
    }
    if let Some(id) = for_window(window.label(), &state.launch) {
        return Some(id);
    }
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        return app.native().take_launch_module().filter(|id| valid_id(id));
    }
    #[allow(unreachable_code)]
    {
        let _ = app;
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn parses_args() {
        assert_eq!(module_from_args(["app", "--module", "bloodnotes"]), Some("bloodnotes".into()));
        assert_eq!(module_from_args(["app", "--module=blood-calc"]), Some("blood-calc".into()));
        assert_eq!(module_from_args(["app", "bloodflow://module/bloodclock/"]), Some("bloodclock".into()));
        assert_eq!(module_from_args(["app", "--module", "../etc"]), None);
        assert_eq!(module_from_args(["app"]), None);
    }

    #[test]
    fn second_launches_wait_until_the_app_is_ready() {
        let w = Waiting::default();
        assert_eq!(w.offer(1), None, "still starting: kept");
        assert_eq!(w.offer(2), None);
        assert!(w.any());
        assert_eq!(w.open(), vec![1, 2], "ready: what waited, in order");
        assert_eq!(w.offer(3), Some(3), "from now on at once");
        assert!(!w.any());
        assert_eq!(w.open(), Vec::<i32>::new());
    }

    #[test]
    fn only_the_main_window_takes_a_launch() {
        let slot = Mutex::new(Some("bloodclock".to_string()));
        assert_eq!(for_window("window-2", &slot), None);
        assert_eq!(*slot.lock().unwrap(), Some("bloodclock".to_string()), "left for the main window");
        assert_eq!(for_window("main", &slot), Some("bloodclock".to_string()));
        assert_eq!(*slot.lock().unwrap(), None);
    }
}
