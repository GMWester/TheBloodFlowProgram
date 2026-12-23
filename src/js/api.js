// Thin wrapper over the Tauri IPC. When the page is opened in a normal browser
// (UI development, screenshots) a small in-memory mock stands in for the backend.

const T = window.__TAURI__;
export const inTauri = !!(T && T.core);

export async function invoke(cmd, args = {}, options) {
  if (inTauri) return options ? T.core.invoke(cmd, args, options) : T.core.invoke(cmd, args);
  return mock(cmd, args);
}

export async function listen(event, handler) {
  if (inTauri) return T.event.listen(event, (e) => handler(e.payload));
  return () => {};
}

/** Events sent to this window only (a listener for any target also gets every other window's). */
export async function listenHere(event, handler) {
  if (inTauri) return T.webviewWindow.getCurrentWebviewWindow().listen(event, (e) => handler(e.payload));
  return () => {};
}

// ---------------------------------------------------------------- browser mock
const mem = {
  settings: JSON.parse(localStorage.getItem('bf-mock-settings') || '{}'),
  installed: JSON.parse(localStorage.getItem('bf-mock-installed') || '[]'),
  storage: {},
};
const persist = () => {
  localStorage.setItem('bf-mock-settings', JSON.stringify(mem.settings));
  localStorage.setItem('bf-mock-installed', JSON.stringify(mem.installed));
};
const MOCK_BASE = new URL('../../dev/modules/', location.href).href.replace(/\/$/, '');

async function mock(cmd, args) {
  switch (cmd) {
    case 'app_info':
      return {
        name: 'BloodFlow', version: '1.0.0', identifier: 'com.gmwester.bloodflow',
        platform: 'browser', arch: 'wasm', mobile: matchMedia('(pointer: coarse)').matches,
        portable: false, dataDir: '(browser preview)', moduleBaseUrl: MOCK_BASE,
        registryUrl: '', repository: 'GMWester/TheBloodFlowProgram', selfUpdating: false, tauriVersion: '-',
      };
    case 'menu_take': return [];
    case 'settings_load': return mem.settings;
    case 'settings_save': mem.settings = args.settings; persist(); return null;
    case 'modules_installed': return mem.installed;
    case 'registry_fetch': {
      const res = await fetch(new URL('../../dev/registry.json', location.href));
      if (!res.ok) throw new Error('Cannot reach the module library (preview mode).');
      return res.json();
    }
    case 'module_install': {
      const reg = await mock('registry_fetch', {});
      const m = reg.find((r) => r.id === args.id);
      if (!m) throw new Error('Unknown module');
      await new Promise((r) => setTimeout(r, 600));
      mem.installed = mem.installed.filter((x) => x.id !== m.id).concat([{ ...m.manifest, dir: '', installedAt: Date.now() / 1000 }]);
      persist();
      return mem.installed.at(-1);
    }
    case 'module_uninstall': mem.installed = mem.installed.filter((x) => x.id !== args.id); persist(); return null;
    case 'module_storage_read': return mem.storage[args.id] || {};
    case 'module_storage_write': {
      const s = (mem.storage[args.id] ||= {});
      if (args.value === null || args.value === undefined) delete s[args.key]; else s[args.key] = args.value;
      return null;
    }
    case 'module_storage_clear': delete mem.storage[args.id]; return null;
    case 'shortcut_support': return { supported: false, kind: 'none' };
    case 'shortcut_list': return {};
    case 'shortcut_create': throw new Error('Shortcuts need the installed app');
    case 'shortcut_remove': return null;
    case 'take_launch_module': return null;
    case 'app_update_check': return { available: false, current: '1.0.0', latest: '1.0.0', method: 'none' };
    case 'app_update_install': throw new Error('Not available in preview');
    case 'open_url': window.open(args.url, '_blank', 'noopener'); return null;
    case 'widget_support': return { desktop: false, native: false, nativeKind: 'none' };
    case 'widget_native_sync': case 'widget_native_set': return null;
    case 'widget_desktop_list': return {};
    case 'widget_desktop_open': case 'widget_native_pin': throw new Error('Needs the installed app');
    case 'take_pending_route': return null;
    case 'system_insets': case 'system_bars_style': return null;
    case 'app_icon_support': return { supported: true, kind: 'window', transparent: true };
    case 'app_icon_set': return null;
    case 'autostart_get': return null;
    case 'doc_take_opened': return [];
    case 'doc_remembered': return [];
    case 'doc_info': return null;
    case 'filetypes_status': return { supported: false, platformMode: 'bundle', registered: false, own: [], opens: 0, canSetDefaults: false };
    case 'filetypes_refresh': return null;
    case 'java_status': return { state: 'impossible', major: args.major, version: null, bytes: null, own: false, reason: 'Programs need BloodFlow on a computer', memory: 0, cpus: 0 };
    case 'java_allowed': return false;
    case 'java_allowed_modules': case 'java_installed': return [];
    case 'java_stop': case 'java_stop_window': case 'java_allow': return null;
    case 'screen_capabilities': return { screenshot: false, recordWebview: !!navigator.mediaDevices?.getDisplayMedia, recordNative: false, audio: true, note: '' };
    case 'screen_recording': return false;
    case 'image_decode_os_supported': return false;
    case 'media_access': case 'media_request_access': case 'default_app': return null;
    case 'doc_pick': case 'doc_save': case 'doc_write': case 'doc_known_folders': case 'media_query': case 'doc_folder_open': case 'doc_remember': case 'doc_forget':
    case 'screen_screenshot': case 'screen_record_start': case 'screen_record_stop': case 'image_decode_os':
      throw new Error('Needs the installed app');
    default: throw new Error('Unknown command ' + cmd);
  }
}
