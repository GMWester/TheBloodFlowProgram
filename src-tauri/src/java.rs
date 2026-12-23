//! Java programs for modules (`BloodFlow.java`, computers only): the user's consent and the commands the
//! bridge (`src/js/bridge.js`) uses. `runtimes.rs` has the Java, `programs.rs` the processes.
//!
//! A program is not sandboxed: it can do whatever the user can do. So BloodFlow asks before a module
//! starts its first one, outside the module's frame, and here every start checks again that the module
//! lists `java` and that the user allowed it for the place this copy of the module came from.

use crate::programs::{Running, Spec};
use crate::runtimes::{self, Installed, Source, Status};
use crate::{files, modules, AppState};
use serde_json::json;
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Runtime, State, WebviewWindow};

#[derive(Default)]
pub struct JavaState {
    pub running: Arc<Running>,
}

/// Which modules may run programs: id -> where the copy came from that the user allowed it for.
fn consent_file(root: &Path) -> std::path::PathBuf {
    root.join("java").join("allowed.json")
}

fn consents(root: &Path) -> BTreeMap<String, String> {
    std::fs::read(consent_file(root)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn allowed(root: &Path, id: &str, source: &str) -> bool {
    consents(root).get(id).is_some_and(|s| s == source)
}

/// `source`: `None` takes it back.
fn allow(root: &Path, id: &str, source: Option<&str>) -> Result<(), String> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = consents(root);
    let changed = match source {
        Some(s) => all.insert(id.into(), s.into()).as_deref() != Some(s),
        None => all.remove(id).is_some(),
    };
    if !changed {
        return Ok(());
    }
    crate::paths::write_atomic(&consent_file(root), &serde_json::to_vec_pretty(&all).map_err(|e| e.to_string())?)
}

/// A module was removed: the next copy of it has to ask again.
pub fn forget(root: &Path, id: &str) {
    let _ = allow(root, id, None);
}

/// Whether BloodFlow should let this module run programs; the reason when not.
fn may_run(state: &AppState, id: &str) -> Result<(), String> {
    let m = modules::installed_manifest(state, id)?;
    if !m.permissions.iter().any(|p| p == "java") {
        return Err(format!("{} must list \"java\" under permissions in manifest.json", m.name));
    }
    if !allowed(&state.paths.root, id, &modules::installed_source(state, id)) {
        return Err(format!("{} may not run programs: you have not allowed it", m.name));
    }
    Ok(())
}

#[tauri::command]
pub fn java_allowed(state: State<'_, AppState>, id: String) -> bool {
    allowed(&state.paths.root, &id, &modules::installed_source(&state, &id))
}

#[tauri::command]
pub fn java_allow(state: State<'_, AppState>, id: String, allow: bool) -> Result<(), String> {
    let source = modules::installed_source(&state, &id);
    self::allow(&state.paths.root, &id, allow.then_some(source.as_str()))
}

/// The installed modules that may run programs.
#[tauri::command]
pub fn java_allowed_modules(state: State<'_, AppState>) -> Vec<String> {
    consents(&state.paths.root).into_iter().filter(|(id, s)| *s == modules::installed_source(&state, id)).map(|(id, _)| id).collect()
}

#[tauri::command]
pub async fn java_status(state: State<'_, AppState>, major: u32) -> Result<Status, String> {
    Ok(runtimes::status(&state.paths.root, &Source::real(), major).await)
}

/// Installs a Java unless it is there. The window hears `java-progress` meanwhile.
#[tauri::command]
pub async fn java_install<R: Runtime>(window: WebviewWindow<R>, state: State<'_, AppState>, major: u32) -> Result<Status, String> {
    let last = Mutex::new(Instant::now());
    let tell = |received: u64, total: u64| {
        let mut l = last.lock().unwrap_or_else(|e| e.into_inner());
        if received < total && l.elapsed() < Duration::from_millis(100) {
            return;
        }
        *l = Instant::now();
        let _ = window.emit_to(window.label(), "java-progress", json!({ "major": major, "received": received, "total": total }));
    };
    runtimes::install(&state.paths.root, &Source::real(), major, tell).await
}

#[tauri::command]
pub fn java_installed(state: State<'_, AppState>) -> Vec<Installed> {
    runtimes::installed(&state.paths.root)
}

#[tauri::command]
pub async fn java_remove(state: State<'_, AppState>, java_state: State<'_, JavaState>, major: u32) -> Result<(), String> {
    if java_state.running.any() {
        return Err("A module runs a Java program. Stop it first.".into());
    }
    runtimes::remove(&state.paths.root, major)
}

/// BloodFlow itself, to start as the guard (Linux: also when an update replaced it on the disk meanwhile).
fn myself() -> Result<std::path::PathBuf, String> {
    if cfg!(target_os = "linux") {
        return Ok("/proc/self/exe".into());
    }
    std::env::current_exe().map_err(|e| e.to_string())
}

/// Starts Java for a module, in a folder of the module's own files. Its output comes as `java-output`
/// { run, lines }, its end as `java-ended` { run, code, stopped }, both to this window.
#[tauri::command]
pub async fn java_run<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    state: State<'_, AppState>,
    java_state: State<'_, JavaState>,
    id: String,
    java: u32,
    args: Vec<String>,
    cwd: String,
) -> Result<u32, String> {
    may_run(&state, &id)?;
    let cwd = files::file_path(&state, &id, &cwd)?;
    std::fs::create_dir_all(&cwd).map_err(|e| format!("Cannot use {}: {e}", cwd.display()))?;
    let exe = runtimes::find(&state.paths.root, &Source::real(), java).ok_or_else(|| format!("Java {java} is not installed yet"))?;
    let label = window.label().to_string();
    let (to, end_app, end_to) = (label.clone(), app.clone(), label.clone());
    java_state.running.start(
        &myself()?,
        &Spec { exe, args, cwd },
        &label,
        move |run, lines| drop(app.emit_to(to.as_str(), "java-output", json!({ "run": run, "lines": lines }))),
        move |run, e| drop(end_app.emit_to(end_to.as_str(), "java-ended", json!({ "run": run, "code": e.code, "stopped": e.stopped }))),
    )
}

/// Text for a program's input.
#[tauri::command]
pub async fn java_write(java_state: State<'_, JavaState>, run: u32, text: String) -> Result<(), String> {
    let p = java_state.running.get(run).ok_or("The program has ended")?;
    tauri::async_runtime::spawn_blocking(move || p.write(&text)).await.map_err(|e| e.to_string())?
}

/// Ends a program and everything it started.
#[tauri::command]
pub fn java_stop(java_state: State<'_, JavaState>, run: u32) {
    if let Some(p) = java_state.running.get(run) {
        p.stop();
    }
}

/// Ends every program of this window: its page starts anew and knows none of them.
#[tauri::command]
pub fn java_stop_window<R: Runtime>(window: WebviewWindow<R>, java_state: State<'_, JavaState>) {
    java_state.running.stop_window(window.label());
}

/// A window closed: what it ran ends with it.
pub fn window_closed<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(s) = app.try_state::<JavaState>() {
        s.running.stop_window(label);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder() -> std::path::PathBuf {
        let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let d = std::env::temp_dir().join(format!("bloodflow-consent-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn consent_belongs_to_a_module_and_its_source() {
        let d = folder();
        assert!(!allowed(&d, "bloodcraft", "https://a/zip"));
        allow(&d, "bloodcraft", Some("https://a/zip")).unwrap();
        assert!(allowed(&d, "bloodcraft", "https://a/zip"));
        assert!(!allowed(&d, "bloodcraft", "https://b/zip"), "the same module from another place");
        assert!(!allowed(&d, "bloodcraft", ""), "a copy that does not say where it is from");
        assert!(!allowed(&d, "bloodzip", "https://a/zip"));
        allow(&d, "bloodzip", Some("C:\\modules\\bloodzip")).unwrap();
        forget(&d, "bloodcraft");
        assert!(!allowed(&d, "bloodcraft", "https://a/zip") && allowed(&d, "bloodzip", "C:\\modules\\bloodzip"));
        std::fs::write(consent_file(&d), b"{ damaged").unwrap();
        assert!(!allowed(&d, "bloodzip", "C:\\modules\\bloodzip"), "nobody, when it cannot be read");
        allow(&d, "bloodzip", Some("x")).unwrap();
        assert!(allowed(&d, "bloodzip", "x"));
    }

    #[test]
    fn only_modules_that_ask_for_it_and_may() {
        let d = folder();
        let state = crate::testing::state(&d);
        let module = |perms: &str| {
            std::fs::create_dir_all(d.join("modules/bloodtest")).unwrap();
            std::fs::write(d.join("modules/bloodtest/manifest.json"), format!(r#"{{ "id": "bloodtest", "name": "BloodTest", "version": "1.0.0", "permissions": [{perms}] }}"#)).unwrap();
            std::fs::write(d.join("modules/bloodtest/.bloodflow-install.json"), r#"{ "source": "https://a/zip" }"#).unwrap();
        };
        module("");
        allow(&d, "bloodtest", Some("https://a/zip")).unwrap();
        assert!(may_run(&state, "bloodtest").unwrap_err().contains("must list \"java\""), "consent alone is not enough");
        module(r#""java""#);
        assert_eq!(may_run(&state, "bloodtest"), Ok(()));
        std::fs::write(d.join("modules/bloodtest/.bloodflow-install.json"), r#"{ "source": "https://b/zip" }"#).unwrap();
        assert!(may_run(&state, "bloodtest").unwrap_err().contains("not allowed"), "installed anew from another place");
        assert!(may_run(&state, "bloodother").is_err());
    }
}
