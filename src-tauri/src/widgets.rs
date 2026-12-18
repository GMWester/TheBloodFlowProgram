//! Module widgets.
//!
//! * In-app widget board (all platforms): handled by the UI (iframes on the home page).
//! * Desktop widgets (Windows, macOS, Linux): small borderless windows that sit on the
//!   desktop (below other windows by default). They are restored when BloodFlow starts,
//!   and keep running when the main window is closed.
//! * Android home-screen widgets: native AppWidgets drawn by the Android plugin from a
//!   catalog the app syncs (see plugins/native/android). Types: clock, text, countdown.
//! * iOS: Apple only allows WidgetKit extensions; the in-app board is used instead.

use crate::{modules, paths::write_atomic, AppState};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use tauri::{AppHandle, Manager, Runtime, State};

pub const LABEL_PREFIX: &str = "widget-";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopWidget {
    pub module: String,
    pub widget: String,
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
    pub width: f64,
    pub height: f64,
    /// "bottom" (on the desktop, below windows), "top" (above everything) or "normal"
    #[serde(default = "default_layer")]
    pub layer: String,
}

fn default_layer() -> String {
    "bottom".into()
}

pub type Records = BTreeMap<String, DesktopWidget>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetSupport {
    /// Floating desktop widgets
    pub desktop: bool,
    /// Native home-screen widgets
    pub native: bool,
    pub native_kind: &'static str,
}

pub fn label_for(module: &str, widget: &str) -> String {
    format!("{LABEL_PREFIX}{module}--{widget}")
}

pub fn size_for(size: &str) -> (f64, f64) {
    match size {
        "wide" => (360.0, 176.0),
        "large" => (360.0, 360.0),
        _ => (176.0, 176.0),
    }
}

fn records_file(state: &AppState) -> std::path::PathBuf {
    state.paths.root.join("desktop-widgets.json")
}

pub fn load_records(state: &AppState) -> Records {
    std::fs::read(records_file(state))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save_records(state: &AppState, records: &Records) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(records).map_err(|e| e.to_string())?;
    write_atomic(&records_file(state), &bytes)
}

fn find_widget(state: &AppState, module: &str, widget: &str) -> Result<(modules::Manifest, modules::WidgetSpec), String> {
    let manifest = modules::installed_manifest(state, module)?;
    let spec = manifest
        .widgets
        .iter()
        .find(|w| w.id == widget)
        .cloned()
        .ok_or_else(|| format!("{} has no widget \"{widget}\"", manifest.name))?;
    Ok((manifest, spec))
}

#[tauri::command]
pub fn widget_support<R: Runtime>(app: AppHandle<R>) -> WidgetSupport {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        WidgetSupport { desktop: false, native: app.native().widgets_supported(), native_kind: "android" }
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        WidgetSupport { desktop: cfg!(desktop), native: false, native_kind: "none" }
    }
}

// ------------------------------------------------------------------ desktop widgets

#[tauri::command]
pub fn widget_desktop_list(state: State<'_, AppState>) -> Records {
    load_records(&state)
}

/// Open (or focus) a desktop widget window. Async: creating windows from a
/// synchronous command can deadlock on Windows.
#[tauri::command]
pub async fn widget_desktop_open<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    module: String,
    widget: String,
) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let (_manifest, spec) = find_widget(&state, &module, &widget)?;
        let label = label_for(&module, &widget);
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.show();
            let _ = w.set_focus();
            return Ok(());
        }
        let mut records = load_records(&state);
        let record = records.entry(label.clone()).or_insert_with(|| {
            let (width, height) = size_for(&spec.size);
            DesktopWidget { module: module.clone(), widget: widget.clone(), x: None, y: None, width, height, layer: default_layer() }
        });
        let record = record.clone();
        save_records(&state, &records)?;
        build_window(&app, &state, &label, &record).map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(mobile)]
    {
        let _ = (app, state, module, widget);
        Err("Desktop widgets are not available on this device".into())
    }
}

#[cfg(desktop)]
pub fn build_window<R: Runtime>(
    app: &AppHandle<R>,
    state: &AppState,
    label: &str,
    record: &DesktopWidget,
) -> tauri::Result<tauri::WebviewWindow<R>> {
    let ctx = serde_json::json!({ "module": record.module, "widget": record.widget, "label": label });
    let mut builder = tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::App("widget.html".into()))
        .on_permission_request(crate::media_permissions)
        .title(format!("BloodFlow widget: {}", record.module))
        .initialization_script(format!("window.__BLOODFLOW_WIDGET__ = {ctx};"))
        .inner_size(record.width, record.height)
        .min_inner_size(120.0, 96.0)
        .decorations(false)
        .resizable(true)
        .skip_taskbar(true)
        .shadow(true)
        .always_on_bottom(record.layer == "bottom")
        .always_on_top(record.layer == "top")
        .background_color(crate::initial_background(&state.paths));
    if let (Some(x), Some(y)) = (record.x, record.y) {
        builder = builder.position(x, y);
    }
    #[cfg(any(windows, target_os = "linux"))]
    if state.paths.portable {
        builder = builder.data_directory(state.paths.root.join("webview"));
    }
    let window = builder.build()?;
    #[cfg(target_os = "linux")]
    crate::allow_geolocation(&window);
    crate::appicon::apply_to_window(&window, &crate::appicon::saved_style(&state.paths));
    Ok(window)
}

/// Remove a desktop widget for good (the × on the widget).
#[tauri::command]
pub fn widget_desktop_close<R: Runtime>(app: AppHandle<R>, state: State<'_, AppState>, label: String) -> Result<(), String> {
    if !label.starts_with(LABEL_PREFIX) {
        return Err("Not a widget".into());
    }
    let mut records = load_records(&state);
    records.remove(&label);
    save_records(&state, &records)?;
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.destroy();
    }
    Ok(())
}

#[tauri::command]
pub fn widget_desktop_layer<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    label: String,
    layer: String,
) -> Result<(), String> {
    let mut records = load_records(&state);
    let rec = records.get_mut(&label).ok_or("Unknown widget")?;
    rec.layer = match layer.as_str() {
        "top" | "bottom" | "normal" => layer.clone(),
        _ => return Err("Layer must be top, bottom or normal".into()),
    };
    save_records(&state, &records)?;
    #[cfg(desktop)]
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.set_always_on_top(layer == "top");
        let _ = w.set_always_on_bottom(layer == "bottom");
    }
    #[cfg(mobile)]
    let _ = app;
    Ok(())
}

/// Close desktop widgets of a module that is being removed.
pub fn close_all_for_module<R: Runtime>(app: &AppHandle<R>, state: &AppState, module: &str) {
    let mut records = load_records(state);
    let labels: Vec<String> = records.iter().filter(|(_, r)| r.module == module).map(|(l, _)| l.clone()).collect();
    for label in &labels {
        records.remove(label);
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.destroy();
        }
    }
    if !labels.is_empty() {
        let _ = save_records(state, &records);
    }
}

/// Re-open saved desktop widgets at startup. Returns how many were opened.
#[cfg(desktop)]
pub fn restore<R: Runtime>(app: &AppHandle<R>) -> usize {
    let Some(state) = app.try_state::<AppState>() else { return 0 };
    let records = load_records(&state);
    let mut opened = 0;
    let mut keep = Records::new();
    for (label, rec) in records {
        if find_widget(&state, &rec.module, &rec.widget).is_err() {
            continue; // module or widget no longer installed
        }
        if build_window(app, &state, &label, &rec).is_ok() {
            opened += 1;
        }
        keep.insert(label, rec);
    }
    let _ = save_records(&state, &keep);
    opened
}

/// Remember where a widget window was moved or resized to (debounced).
#[cfg(desktop)]
pub fn track_bounds<R: Runtime>(window: &tauri::Window<R>, event: &tauri::WindowEvent) {
    use std::sync::atomic::{AtomicU64, Ordering};
    static GENERATION: AtomicU64 = AtomicU64::new(0);
    if !window.label().starts_with(LABEL_PREFIX) {
        return;
    }
    if !matches!(event, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)) {
        return;
    }
    let gen = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(400));
        if GENERATION.load(Ordering::SeqCst) != gen {
            return;
        }
        let Some(state) = window.app_handle().try_state::<AppState>() else { return };
        let scale = window.scale_factor().unwrap_or(1.0);
        let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) else { return };
        if size.width == 0 || size.height == 0 {
            return; // minimised
        }
        let mut records = load_records(&state);
        if let Some(rec) = records.get_mut(window.label()) {
            let p = pos.to_logical::<f64>(scale);
            let s = size.to_logical::<f64>(scale);
            rec.x = Some(p.x);
            rec.y = Some(p.y);
            rec.width = s.width;
            rec.height = s.height;
            let _ = save_records(&state, &records);
        }
    });
}

// ------------------------------------------------------------------ native (Android) widgets

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeCatalogEntry {
    pub module: String,
    pub widget: String,
    pub name: String,
    pub module_name: String,
    pub description: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub icon_path: Option<String>,
}

/// Every native-capable widget of the installed modules.
pub fn native_catalog(state: &AppState) -> Vec<NativeCatalogEntry> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(&state.paths.modules) else { return out };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let Ok(m) = modules::read_manifest(&entry.path()) else { continue };
        for w in &m.widgets {
            let Some(kind) = w.android_type() else { continue };
            let icon_path = state.paths.icon_cache().join(format!("{}.widget.png", m.id));
            if !icon_path.exists() {
                let svg = crate::icons::module_svg(&state.paths, &m);
                if let Ok(png) = crate::icons::render_svg(&svg, 96, 0.0, None).and_then(|i| crate::icons::encode_png(&i)) {
                    let _ = std::fs::create_dir_all(state.paths.icon_cache());
                    let _ = std::fs::write(&icon_path, png);
                }
            }
            out.push(NativeCatalogEntry {
                module: m.id.clone(),
                widget: w.id.clone(),
                name: w.name.clone(),
                module_name: m.name.clone(),
                description: w.description.clone(),
                kind,
                icon_path: icon_path.exists().then(|| icon_path.to_string_lossy().to_string()),
            });
        }
    }
    out
}

/// Tell the home-screen widget host which module widgets exist and which colours to use.
#[tauri::command]
pub fn widget_native_sync<R: Runtime>(app: AppHandle<R>, state: State<'_, AppState>, palette: Value) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        let catalog = serde_json::to_value(native_catalog(&state)).map_err(|e| e.to_string())?;
        return app.native().sync_widgets(serde_json::json!({ "catalog": catalog, "palette": palette }));
    }
    #[allow(unreachable_code)]
    {
        let _ = (app, state, palette, native_catalog);
        Ok(())
    }
}

/// Data shown by a native widget: `{ title, value, subtitle, endsAt }` (all optional).
#[tauri::command]
pub fn widget_native_set<R: Runtime>(app: AppHandle<R>, module: String, widget: String, data: Value) -> Result<(), String> {
    if !modules::valid_id(&module) || !modules::valid_id(&widget) {
        return Err("Invalid id".into());
    }
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        return app.native().set_widget_data(serde_json::json!({ "module": module, "widget": widget, "data": data }));
    }
    #[allow(unreachable_code)]
    {
        let _ = (app, data);
        Ok(())
    }
}

/// Ask the launcher to place a module widget on the home screen.
#[tauri::command]
pub fn widget_native_pin<R: Runtime>(app: AppHandle<R>, state: State<'_, AppState>, module: String, widget: String) -> Result<bool, String> {
    let (_m, spec) = find_widget(&state, &module, &widget)?;
    if spec.android_type().is_none() {
        return Err("This widget has no home-screen version".into());
    }
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        return app.native().pin_widget(serde_json::json!({ "module": module, "widget": widget }));
    }
    #[allow(unreachable_code)]
    {
        let _ = app;
        Err("Home-screen widgets are not available on this device".into())
    }
}

/// Open a module in the main window (used by widgets).
#[tauri::command]
pub fn open_module_in_main<R: Runtime>(app: AppHandle<R>, id: String) -> Result<(), String> {
    if !modules::valid_id(&id) {
        return Err("Invalid module id".into());
    }
    crate::launch::request_open(&app, id);
    Ok(())
}

/// Show a page of the main window, e.g. "#/settings/bloodclock" (used by widgets).
#[tauri::command]
pub fn navigate_main<R: Runtime>(app: AppHandle<R>, route: String) -> Result<(), String> {
    use tauri::Emitter;
    let valid = route.len() < 100
        && route.starts_with("#/")
        && route[2..].chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '/');
    if !valid {
        return Err("Invalid route".into());
    }
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut slot) = state.pending_route.lock() {
            *slot = Some(route.clone());
        }
    }
    let window = crate::ensure_main_window(&app).map_err(|e| e.to_string())?;
    let _ = app.emit_to("main", "navigate", route);
    #[cfg(desktop)]
    {
        let _ = window.unminimize();
        let _ = window.show();
    }
    let _ = window.set_focus();
    Ok(())
}

/// A page another window asked the main window to show (cleared once read).
#[tauri::command]
pub fn take_pending_route<R: Runtime>(window: tauri::WebviewWindow<R>, state: State<'_, AppState>) -> Option<String> {
    crate::launch::for_window(window.label(), &state.pending_route)
}
