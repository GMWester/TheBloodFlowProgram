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

/// Remember a module to open and tell the UI (used when the app is already running).
pub fn request_open<R: Runtime>(app: &AppHandle<R>, id: String) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut slot) = state.launch.lock() {
            *slot = Some(id.clone());
        }
    }
    let _ = app.emit("launch-module", id);
    if let Ok(window) = crate::ensure_main_window(app) {
        #[cfg(desktop)]
        {
            let _ = window.unminimize();
            let _ = window.show();
        }
        let _ = window.set_focus();
    }
}

/// The module the app was asked to open, if any. Cleared once read.
#[tauri::command]
pub fn take_launch_module<R: Runtime>(app: AppHandle<R>, state: State<'_, AppState>) -> Option<String> {
    if let Some(id) = state.launch.lock().ok().and_then(|mut s| s.take()) {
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

    #[test]
    fn parses_args() {
        assert_eq!(module_from_args(["app", "--module", "bloodnotes"]), Some("bloodnotes".into()));
        assert_eq!(module_from_args(["app", "--module=blood-calc"]), Some("blood-calc".into()));
        assert_eq!(module_from_args(["app", "bloodflow://module/bloodclock/"]), Some("bloodclock".into()));
        assert_eq!(module_from_args(["app", "--module", "../etc"]), None);
        assert_eq!(module_from_args(["app"]), None);
    }
}
