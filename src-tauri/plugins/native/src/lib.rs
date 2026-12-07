#![cfg_attr(not(target_os = "android"), allow(dead_code))]
//! Native bridge used by The BloodFlow Program.
//!
//! On Android it talks to `NativePlugin.kt` (pinned home-screen shortcuts and the
//! module a shortcut asked to open). On every other platform it is a no-op so the
//! app crate can call it unconditionally.

use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PinShortcutRequest {
    pub id: String,
    pub label: String,
    /// PNG bytes, base64 encoded. Rendered as an adaptive icon (keep art inside the centre 66%).
    pub icon_png_base64: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct IdRequest {
    id: String,
}

#[derive(Debug, Default, Deserialize)]
struct SupportedResponse {
    #[serde(default)]
    supported: bool,
}

#[derive(Debug, Default, Deserialize)]
struct RequestedResponse {
    #[serde(default)]
    requested: bool,
}

#[derive(Debug, Default, Deserialize)]
struct LaunchModuleResponse {
    #[serde(default)]
    module: Option<String>,
}

#[cfg(target_os = "android")]
pub struct Native<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[cfg(not(target_os = "android"))]
pub struct Native<R: Runtime>(std::marker::PhantomData<fn() -> R>);

impl<R: Runtime> Native<R> {
    /// Whether the launcher accepts pinned shortcuts.
    pub fn shortcuts_supported(&self) -> bool {
        #[cfg(target_os = "android")]
        {
            self.0
                .run_mobile_plugin::<SupportedResponse>("shortcutsSupported", ())
                .map(|r| r.supported)
                .unwrap_or(false)
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = SupportedResponse::default();
            false
        }
    }

    /// Ask the launcher to pin a shortcut. Returns true when the system dialog was shown.
    pub fn pin_shortcut(&self, request: PinShortcutRequest) -> Result<bool, String> {
        #[cfg(target_os = "android")]
        {
            self.0
                .run_mobile_plugin::<RequestedResponse>("pinShortcut", request)
                .map(|r| r.requested)
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = (request, RequestedResponse::default());
            Err("Home-screen shortcuts are not supported on this platform".into())
        }
    }

    /// Disable a pinned shortcut and remove its dynamic entry.
    pub fn remove_shortcut(&self, id: &str) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            self.0
                .run_mobile_plugin::<serde_json::Value>("removeShortcut", IdRequest { id: id.to_string() })
                .map(|_| ())
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = IdRequest { id: id.to_string() };
            Ok(())
        }
    }

    /// The module id a home-screen shortcut asked to open, if any (cleared once read).
    pub fn take_launch_module(&self) -> Option<String> {
        #[cfg(target_os = "android")]
        {
            self.0
                .run_mobile_plugin::<LaunchModuleResponse>("takeLaunchModule", ())
                .ok()
                .and_then(|r| r.module)
        }
        #[cfg(not(target_os = "android"))]
        {
            LaunchModuleResponse::default().module
        }
    }
}

impl<R: Runtime> Native<R> {
    /// Whether this device can show BloodFlow home-screen widgets.
    pub fn widgets_supported(&self) -> bool {
        #[cfg(target_os = "android")]
        {
            self.0
                .run_mobile_plugin::<SupportedResponse>("widgetsSupported", ())
                .map(|r| r.supported)
                .unwrap_or(false)
        }
        #[cfg(not(target_os = "android"))]
        {
            false
        }
    }

    /// `{ catalog: [...], palette: {...} }` — the widgets home-screen hosts may show.
    pub fn sync_widgets(&self, payload: serde_json::Value) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            self.0
                .run_mobile_plugin::<serde_json::Value>("syncWidgets", payload)
                .map(|_| ())
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = payload;
            Ok(())
        }
    }

    /// `{ module, widget, data: { title, value, subtitle, endsAt } }`
    pub fn set_widget_data(&self, payload: serde_json::Value) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            self.0
                .run_mobile_plugin::<serde_json::Value>("setWidgetData", payload)
                .map(|_| ())
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = payload;
            Ok(())
        }
    }

    /// `{ module, widget }` — asks the launcher to pin a widget. True when the dialog was shown.
    pub fn pin_widget(&self, payload: serde_json::Value) -> Result<bool, String> {
        #[cfg(target_os = "android")]
        {
            self.0
                .run_mobile_plugin::<RequestedResponse>("pinWidget", payload)
                .map(|r| r.requested)
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = payload;
            Err("Home-screen widgets are not supported on this platform".into())
        }
    }
}

impl<R: Runtime> Native<R> {
    /// `{ top, bottom, left, right }` in CSS pixels: status bar, navigation bar, cut-outs, keyboard.
    pub fn system_insets(&self) -> Option<serde_json::Value> {
        #[cfg(target_os = "android")]
        {
            self.0.run_mobile_plugin::<serde_json::Value>("systemInsets", ()).ok()
        }
        #[cfg(not(target_os = "android"))]
        {
            None
        }
    }

    /// Switch the launcher icon style: "dark", "light", "oled" or "clear".
    pub fn set_app_icon(&self, style: &str) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            self.0
                .run_mobile_plugin::<serde_json::Value>("setAppIcon", serde_json::json!({ "style": style }))
                .map(|_| ())
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = style;
            Ok(())
        }
    }

    /// Dark theme = light status-bar icons, and the other way round.
    pub fn set_system_bars(&self, dark: bool) {
        #[cfg(target_os = "android")]
        {
            let _ = self
                .0
                .run_mobile_plugin::<serde_json::Value>("setSystemBars", serde_json::json!({ "dark": dark }));
        }
        #[cfg(not(target_os = "android"))]
        let _ = dark;
    }
}

impl<R: Runtime> Native<R> {
    /// Call any method of NativePlugin.kt with a JSON payload (blocks until it answers, so
    /// call it from a background thread). Errors on platforms without the native bridge.
    pub fn call(&self, method: &str, payload: serde_json::Value) -> Result<serde_json::Value, String> {
        #[cfg(target_os = "android")]
        {
            self.0
                .run_mobile_plugin::<serde_json::Value>(method, payload)
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = (method, payload);
            Err("Not available on this platform".into())
        }
    }
}

/// Access the native bridge from any manager (`app.native()`).
pub trait NativeExt<R: Runtime> {
    fn native(&self) -> &Native<R>;
}

impl<R: Runtime, T: Manager<R>> NativeExt<R> for T {
    fn native(&self) -> &Native<R> {
        self.state::<Native<R>>().inner()
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("bloodflow-native")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                let handle =
                    api.register_android_plugin("com.gmwester.bloodflow.bridge", "NativePlugin")?;
                app.manage(Native(handle));
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = api;
                app.manage(Native::<R>(std::marker::PhantomData));
            }
            Ok(())
        })
        .build()
}
