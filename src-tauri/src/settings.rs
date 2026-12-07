//! App settings: one JSON document owned by the UI, stored in the data folder.

use crate::{paths::write_atomic, AppState};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Runtime, State};

#[tauri::command]
pub fn settings_load(state: State<'_, AppState>) -> Result<Value, String> {
    let file = state.paths.settings_file();
    match std::fs::read(&file) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes).unwrap_or(Value::Object(Default::default()))),
        Err(_) => Ok(Value::Object(Default::default())),
    }
}

#[tauri::command]
pub fn settings_save<R: Runtime>(app: AppHandle<R>, state: State<'_, AppState>, settings: Value) -> Result<(), String> {
    if !settings.is_object() {
        return Err("Settings must be a JSON object".into());
    }
    let bytes = serde_json::to_vec_pretty(&settings).map_err(|e| e.to_string())?;
    write_atomic(&state.paths.settings_file(), &bytes)?;
    // Desktop widget windows follow theme changes.
    let _ = app.emit("settings-changed", settings);
    Ok(())
}
