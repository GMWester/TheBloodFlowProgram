//! The BloodFlow Program — core app.
//!
//! The core is deliberately small: a launcher, a module manager, settings/themes and
//! updates. Everything else is an optional module that is downloaded from the module
//! library, stored on disk and only loaded while the user has it open.

mod appicon;
mod capture;
mod docs;
#[cfg(desktop)]
mod drop;
mod files;
mod filetypes;
mod icons;
#[cfg_attr(mobile, path = "java_mobile.rs")]
mod java;
mod launch;
mod media;
mod menus;
mod mime;
mod modules;
mod paths;
#[cfg(desktop)]
#[doc(hidden)] // public for tests/programs.rs
pub mod programs;
mod protocol;
#[cfg(desktop)]
mod runtimes;
mod settings;
mod shortcuts;
mod stream;
#[cfg(test)]
mod testing;
mod update;
mod widgets;
mod windows;

use serde::Serialize;
use std::sync::Mutex;
use tauri::{Manager, Runtime};

pub struct AppState {
    pub paths: paths::AppPaths,
    pub launch: Mutex<Option<String>>,
    pub pending_route: Mutex<Option<String>>,
    pub storage_lock: Mutex<()>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    name: String,
    version: String,
    identifier: String,
    platform: &'static str,
    arch: &'static str,
    mobile: bool,
    portable: bool,
    data_dir: String,
    module_base_url: &'static str,
    registry_url: &'static str,
    repository: &'static str,
    self_updating: bool,
    tauri_version: &'static str,
}

#[tauri::command]
fn app_info<R: Runtime>(app: tauri::AppHandle<R>, state: tauri::State<'_, AppState>) -> AppInfo {
    AppInfo {
        name: app.package_info().name.clone(),
        version: app.package_info().version.to_string(),
        identifier: app.config().identifier.clone(),
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        mobile: cfg!(mobile),
        portable: state.paths.portable,
        data_dir: state.paths.root.to_string_lossy().to_string(),
        module_base_url: protocol::BASE_URL,
        registry_url: modules::DEFAULT_REGISTRY_URL,
        repository: update::REPOSITORY,
        self_updating: update::self_updating(state.paths.portable),
        tauri_version: tauri::VERSION,
    }
}

/// Open a web link, mail address or phone number in the system handler.
#[tauri::command]
fn open_url<R: Runtime>(app: tauri::AppHandle<R>, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let allowed = ["https://", "http://", "mailto:", "tel:"];
    if !allowed.iter().any(|p| url.starts_with(p)) {
        return Err("Only web, mail and phone links can be opened".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Window background before the UI paints, matching the saved theme to avoid a flash.
#[cfg(desktop)]
pub(crate) fn initial_background(paths: &paths::AppPaths) -> tauri::window::Color {
    let settings: serde_json::Value = std::fs::read(paths.settings_file())
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    let mode = settings.pointer("/theme/mode").and_then(|v| v.as_str()).unwrap_or("system");
    let hex = match mode {
        "light" => "#f2f2f3".to_string(),
        "oled" => "#000000".to_string(),
        "custom" => settings
            .pointer("/theme/custom/bg")
            .and_then(|v| v.as_str())
            .unwrap_or("#262626")
            .to_string(),
        _ => "#262626".to_string(),
    };
    let h = hex.trim_start_matches('#');
    let p = |i: usize| u8::from_str_radix(h.get(i..i + 2).unwrap_or("26"), 16).unwrap_or(0x26);
    tauri::window::Color(p(0), p(2), p(4), 255)
}

/// WebKitGTK denies geolocation unless the app allows it (modules reach location only
/// through the SDK bridge in the app's own frame), and leaves camera, microphone and
/// screen capture switched off unless the app turns them on.
#[cfg(target_os = "linux")]
pub(crate) fn allow_geolocation<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    let _ = window.with_webview(|wv| {
        use webkit2gtk::{glib::prelude::*, PermissionRequestExt, SettingsExt, WebViewExt};
        let view = wv.inner();
        if let Some(settings) = WebViewExt::settings(&view) {
            settings.set_enable_media_stream(true);
            settings.set_enable_mediasource(true);
            settings.set_enable_media_capabilities(true);
            settings.set_media_playback_requires_user_gesture(false);
            settings.set_enable_webrtc(true);
        }
        view.connect_permission_request(|_, request| {
            if request.is::<webkit2gtk::GeolocationPermissionRequest>() {
                request.allow();
                true
            } else {
                false
            }
        });
    });
}

/// Camera, microphone and screen capture requests from module frames. A module only gets
/// them when its manifest asks (the app sets the frame's `allow` attribute accordingly);
/// the operating system still asks the user the first time.
pub(crate) fn media_permissions<R: Runtime>(
    _webview: tauri::Webview<R>,
    kind: tauri::webview::PermissionKind,
) -> tauri::webview::PermissionResponse {
    use tauri::webview::{PermissionKind as K, PermissionResponse as P};
    match kind {
        K::Camera | K::Microphone | K::DisplayCapture | K::Geolocation => P::Allow,
        _ => P::Default,
    }
}

/// Height of the phone's status bar, navigation bar and keyboard, in CSS pixels
/// (Android draws apps edge to edge and does not tell the web view on its own).
#[tauri::command]
fn system_insets<R: Runtime>(app: tauri::AppHandle<R>) -> Option<serde_json::Value> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        return app.native().system_insets();
    }
    #[allow(unreachable_code)]
    {
        let _ = app;
        None
    }
}

/// Light or dark status-bar icons to match the theme (Android).
#[tauri::command]
fn system_bars_style<R: Runtime>(app: tauri::AppHandle<R>, dark: bool) {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        app.native().set_system_bars(dark);
    }
    #[cfg(not(target_os = "android"))]
    let _ = (app, dark);
}

/// What every BloodFlow window starts from (the main one and, on computers, `window-<n>`): its
/// size and colours, and the same web view data folder (portable copies keep it beside the app).
pub(crate) fn window_builder<'a, R: Runtime>(app: &'a tauri::AppHandle<R>, label: &str) -> tauri::WebviewWindowBuilder<'a, R, tauri::AppHandle<R>> {
    #[allow(unused_mut)]
    let mut window = tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::App("index.html".into()))
        .on_permission_request(media_permissions);
    #[cfg(desktop)]
    {
        let state = app.state::<AppState>();
        window = window
            .title("The BloodFlow Program")
            .inner_size(1120.0, 780.0)
            .min_inner_size(360.0, 520.0)
            .background_color(initial_background(&state.paths));
        #[cfg(any(windows, target_os = "linux"))]
        if state.paths.portable {
            window = window.data_directory(state.paths.root.join("webview"));
        }
    }
    window
}

/// What every window gets once it is made.
pub(crate) fn after_build<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    #[cfg(target_os = "linux")]
    allow_geolocation(window);
    #[cfg(desktop)]
    appicon::apply_to_window(window, &appicon::saved_style(&window.app_handle().state::<AppState>().paths));
    #[cfg(not(any(desktop, target_os = "linux")))]
    let _ = window;
}

/// Create the main window, or show it again if it exists.
pub(crate) fn ensure_main_window<R: Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<tauri::WebviewWindow<R>> {
    // One at a time: it takes a moment until a new window is known, and two threads asking meanwhile
    // would make two. Nobody waits for ever (a window made on another thread needs the main one).
    static MAKING: Mutex<()> = Mutex::new(());
    let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
    let _one = loop {
        match MAKING.try_lock() {
            Ok(g) => break Some(g),
            Err(std::sync::TryLockError::Poisoned(g)) => break Some(g.into_inner()),
            Err(std::sync::TryLockError::WouldBlock) if std::time::Instant::now() > until => break None,
            Err(std::sync::TryLockError::WouldBlock) => std::thread::sleep(std::time::Duration::from_millis(10)),
        }
    };
    if let Some(w) = app.get_webview_window("main") {
        return Ok(w);
    }
    #[allow(unused_mut)]
    let mut builder = window_builder(app, "main");
    #[cfg(desktop)]
    {
        builder = builder.center();
    }
    let window = builder.build()?;
    after_build(&window);
    Ok(window)
}

/// Start BloodFlow when the user signs in (desktop). Starts in the background with
/// only the desktop widgets showing.
#[tauri::command]
fn autostart_get<R: Runtime>(app: tauri::AppHandle<R>) -> Option<bool> {
    #[cfg(desktop)]
    {
        use tauri_plugin_autostart::ManagerExt;
        return app.autolaunch().is_enabled().ok();
    }
    #[allow(unreachable_code)]
    {
        let _ = app;
        None
    }
}

#[tauri::command]
fn autostart_set<R: Runtime>(app: tauri::AppHandle<R>, enabled: bool) -> Result<(), String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_autostart::ManagerExt;
        let al = app.autolaunch();
        return if enabled { al.enable() } else { al.disable() }.map_err(|e| e.to_string());
    }
    #[allow(unreachable_code)]
    {
        let _ = (app, enabled);
        Err("Not available on this device".into())
    }
}

/// Native GPS on Android and iOS (desktop uses the web view's geolocation).
fn mobile_geolocation<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    #[cfg(mobile)]
    {
        tauri_plugin_geolocation::init()
    }
    #[cfg(desktop)]
    {
        tauri::plugin::Builder::new("geolocation-desktop").build()
    }
}

/// What BloodFlow is asked to open. While it is still starting this waits (`EARLY`) until its state and
/// its main window are there; files used to get lost, or open twice in two windows.
enum Open {
    Files(Vec<docs::OpenItem>),
    #[cfg_attr(not(any(target_os = "macos", target_os = "ios", target_os = "android")), allow(dead_code))]
    Module(String),
    #[cfg(desktop)]
    Menu(menus::MenuRequest),
    /// A second start of BloodFlow: its arguments and the folder it was started in.
    #[cfg(desktop)]
    Again(Vec<String>, String),
}

static EARLY: launch::Waiting<Open> = launch::Waiting::new();

fn open_now<R: Runtime>(app: &tauri::AppHandle<R>, what: Open) {
    match what {
        Open::Files(items) => docs::open_from_os(app, items),
        Open::Module(id) => launch::request_open(app, id),
        #[cfg(desktop)]
        Open::Menu(r) => menus::request(app, r),
        #[cfg(desktop)]
        Open::Again(argv, cwd) => second_launch(app, argv, cwd),
    }
}

/// Opens it now, or as soon as BloodFlow has started.
fn open_when_ready<R: Runtime>(app: &tauri::AppHandle<R>, what: Open) {
    if let Some(what) = EARLY.offer(what) {
        open_now(app, what);
    }
}

/// BloodFlow was started again while it runs: files, a menu entry, a module or just its window.
#[cfg(desktop)]
fn second_launch<R: Runtime>(app: &tauri::AppHandle<R>, argv: Vec<String>, cwd: String) {
    // a right-click entry chosen while BloodFlow runs (Windows: one launch per item)
    if let Some(r) = menus::parse_args(&argv, std::path::Path::new(&cwd)) {
        menus::request(app, r);
        return;
    }
    // Files double-clicked while BloodFlow is running arrive here.
    let files: Vec<std::path::PathBuf> = argv
        .iter()
        .skip(1)
        .filter(|a| !a.starts_with('-') && !a.contains("://"))
        .map(|a| {
            let p = std::path::PathBuf::from(a);
            if p.is_relative() { std::path::Path::new(&cwd).join(p) } else { p }
        })
        .filter(|p| p.is_file())
        .collect();
    if !files.is_empty() {
        docs::open_from_os(app, files.into_iter().map(docs::OpenItem::Path).collect());
        return;
    }
    match launch::module_from_args(&argv) {
        Some(id) => launch::request_open(app, id),
        None if argv.iter().any(|a| a == "--background") => {}
        None => {
            if let Ok(w) = ensure_main_window(app) {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    // BloodFlow as the guard of a program it started (macOS, Linux): that is all it does then.
    #[cfg(desktop)]
    if let Some(code) = programs::guard_cli(&args) {
        std::process::exit(code);
    }
    // `bloodflow --thumbnail <in> <out> <size>`: file manager thumbnails, no window.
    if let Some(code) = filetypes::thumbnail_cli(&args) {
        std::process::exit(code);
    }
    let initial_files = docs::paths_from_args(&args);
    // `--menu <module>:<entry> -- <items>`: a right-click entry (src-tauri/src/menus.rs)
    #[cfg_attr(mobile, allow(unused_variables))]
    let initial_menu = menus::parse_args(&args, &std::env::current_dir().unwrap_or_default());
    let portable_root = paths::detect_portable();
    let initial_module = launch::module_from_args(std::env::args());
    // `--background`: started at sign-in; show only the desktop widgets.
    let background = std::env::args().any(|a| a == "--background");

    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default().manage(menus::MenuState::default());

    #[cfg(desktop)]
    {
        // Must be the first plugin: a second launch hands its arguments to the running app.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            open_when_ready(app, Open::Again(argv, cwd));
        }));
        builder = builder
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_autostart::init(
                tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                Some(vec!["--background"]),
            ))
            .on_window_event(|window, event| {
                widgets::track_bounds(window, event);
                // files dragged from the file manager onto a window (src-tauri/src/drop.rs)
                if let tauri::WindowEvent::DragDrop(e) = event {
                    drop::on_drag(window, e);
                }
                if let tauri::WindowEvent::Destroyed = event {
                    windows::closed(window.app_handle(), window.label());
                }
            });
    }

    #[cfg(not(target_os = "android"))]
    {
        builder = builder.plugin(tauri_plugin_dialog::init());
    }

    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_bloodflow_native::init())
        .plugin(mobile_geolocation())
        .register_asynchronous_uri_scheme_protocol(protocol::SCHEME, protocol::handle)
        .setup(move |app| {
            let paths = paths::AppPaths::resolve(app.handle(), portable_root.clone())?;
            app.manage(AppState {
                paths,
                launch: Mutex::new(initial_module.clone()),
                pending_route: Mutex::new(None),
                storage_lock: Mutex::new(()),
            });
            #[cfg(target_os = "android")]
            files::repair_number_lists(&app.state::<AppState>());
            app.manage(update::UpdateState::default());
            app.manage(docs::DocStore::default());
            app.manage(windows::WindowsState::default());
            #[cfg(desktop)]
            app.manage(java::JavaState::default());
            // before any document is shared: their stream URLs point at it (Linux)
            stream::start(app.handle());
            docs::clear_uploads(app.handle());
            #[cfg(desktop)]
            update::cleanup_after_update();
            app.manage(capture::CaptureState::default());
            #[cfg(desktop)]
            filetypes::sync(app.handle());
            #[cfg(desktop)]
            menus::sync(app.handle());

            #[cfg(target_os = "macos")]
            {
                let style = appicon::saved_style(&app.state::<AppState>().paths);
                if style != "dark" {
                    let _ = appicon::apply(app.handle(), &style);
                }
            }
            #[cfg(desktop)]
            {
                let widgets_open = widgets::restore(app.handle());
                if background && widgets_open == 0 && !EARLY.any() {
                    // Nothing to show at sign-in.
                    app.handle().exit(0);
                    return Ok(());
                }
                if !background || initial_module.is_some() {
                    ensure_main_window(app.handle())?;
                }
            }
            #[cfg(mobile)]
            {
                let _ = background;
                ensure_main_window(app.handle())?;
            }
            // the window is there: files, a right-click entry, and what came in meanwhile
            if !initial_files.is_empty() {
                open_now(app.handle(), Open::Files(initial_files.iter().cloned().map(docs::OpenItem::Path).collect()));
            }
            #[cfg(desktop)]
            if let Some(r) = initial_menu {
                open_now(app.handle(), Open::Menu(r));
            }
            for what in EARLY.open() {
                open_now(app.handle(), what);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            open_url,
            settings::settings_load,
            settings::settings_save,
            modules::registry_fetch,
            modules::modules_installed,
            modules::module_install,
            modules::module_uninstall,
            modules::module_storage_read,
            modules::module_storage_write,
            modules::module_storage_clear,
            shortcuts::shortcut_support,
            shortcuts::shortcut_list,
            shortcuts::shortcut_create,
            shortcuts::shortcut_remove,
            launch::take_launch_module,
            update::app_update_check,
            update::app_update_install,
            widgets::widget_support,
            widgets::widget_desktop_list,
            widgets::widget_desktop_open,
            widgets::widget_desktop_close,
            widgets::widget_desktop_layer,
            widgets::widget_native_sync,
            widgets::widget_native_set,
            widgets::widget_native_pin,
            widgets::open_module_in_main,
            widgets::navigate_main,
            widgets::take_pending_route,
            autostart_get,
            autostart_set,
            system_insets,
            system_bars_style,
            files::module_file_download,
            files::module_file_download_cancel,
            files::module_file_write,
            files::module_file_list,
            files::module_file_remove,
            files::module_file_move,
            files::module_file_usage,
            files::module_http,
            java::java_status,
            java::java_install,
            java::java_installed,
            java::java_remove,
            java::java_allowed,
            java::java_allow,
            java::java_allowed_modules,
            java::java_run,
            java::java_write,
            java::java_stop,
            java::java_stop_window,
            appicon::app_icon_support,
            appicon::app_icon_set,
            docs::doc_pick,
            docs::doc_save,
            docs::doc_write,
            docs::upload_part,
            docs::doc_info,
            docs::doc_take_opened,
            docs::menu_take,
            menus::menus_status,
            menus::menus_refresh,
            windows::window_busy,
            docs::doc_take_unhandled,
            docs::doc_view_elsewhere,
            docs::doc_folder_list,
            docs::doc_folder_scan,
            docs::doc_folder_open,
            docs::doc_folder_write,
            docs::doc_open_in_window,
            docs::doc_remember,
            docs::doc_remembered,
            docs::doc_forget,
            docs::doc_known_folders,
            docs::doc_from_module_file,
            docs::doc_copy_to_module,
            filetypes::filetypes_status,
            filetypes::filetypes_refresh,
            filetypes::filetypes_make_default,
            filetypes::filetypes_make_default_all,
            capture::screen_capabilities,
            capture::screen_screenshot,
            capture::screen_record_start,
            capture::screen_record_stop,
            capture::screen_recording,
            media::media_query,
            media::media_access,
            media::media_request_access,
            media::default_app,
            media::open_app_settings,
            media::media_thumbnail,
            media::image_decode_os,
            media::image_decode_os_supported,
        ])
        .build(tauri::generate_context!())
        .expect("error while building The BloodFlow Program")
        .run(|_app, _event| {
            // macOS delivers bloodflow://module/<id> links (module shortcuts) and files
            // (Finder "Open with"); iOS and Android deliver opened and shared files.
            #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
            if let tauri::RunEvent::Opened { urls } = &_event {
                if let Some(id) = urls.iter().find_map(|u| launch::module_from_url(u.as_str())) {
                    open_when_ready(_app, Open::Module(id));
                }
                let items: Vec<docs::OpenItem> = urls
                    .iter()
                    .filter_map(|u| match u.scheme() {
                        "file" => u.to_file_path().ok().map(docs::OpenItem::Path),
                        "content" => Some(docs::OpenItem::Uri(u.to_string())),
                        _ => None,
                    })
                    .collect();
                open_when_ready(_app, Open::Files(items));
            }
        });
}
