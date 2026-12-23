//! `java.rs` on phones: the same commands, which say that this is for computers.

use serde_json::{json, Value};

const ONLY: &str = "Modules can run programs only on computers";

macro_rules! only_on_computers {
    ($($name:ident),*) => { $( #[tauri::command] pub fn $name() -> Result<(), String> { Err(ONLY.into()) } )* };
}
only_on_computers!(java_allow, java_install, java_remove, java_run, java_write);

#[tauri::command]
pub fn java_status(major: u32) -> Value {
    json!({ "state": "impossible", "major": major, "version": null, "bytes": null, "own": false, "reason": ONLY, "memory": 0, "cpus": 0 })
}

#[tauri::command]
pub fn java_allowed() -> bool {
    false
}

#[tauri::command]
pub fn java_allowed_modules() -> Vec<String> {
    vec![]
}

#[tauri::command]
pub fn java_installed() -> Vec<Value> {
    vec![]
}

#[tauri::command]
pub fn java_stop() {}

#[tauri::command]
pub fn java_stop_window() {}
