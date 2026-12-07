// User actions on modules: install, update, remove, shortcuts.
import { invoke } from './api.js';
import { state, notify, refreshInstalled, refreshShortcuts, installedById } from './state.js';
import { toast, errorText, confirmDialog } from './ui.js';

const busy = new Set();
export const isBusy = (id) => busy.has(id);

export async function installModule(remote, { quiet = false } = {}) {
  if (busy.has(remote.id)) return false;
  const wasInstalled = !!installedById(remote.id);
  busy.add(remote.id);
  state.progress[remote.id] = { stage: 'download', received: 0, total: null };
  notify('progress');
  try {
    await invoke('module_install', { id: remote.id, source: remote.zipUrl });
    await refreshInstalled();
    if (!wasInstalled && state.settings.modules.autoShortcut && state.shortcutSupport.supported) {
      await createShortcut(remote.id, { quiet: true });
    } else if (wasInstalled && state.shortcuts[remote.id]?.length && state.shortcutSupport.kind === 'desktop') {
      // Refresh the shortcut so a changed name or icon shows up.
      await createShortcut(remote.id, { quiet: true });
    }
    if (!quiet) toast(wasInstalled ? `${remote.name} updated` : `${remote.name} installed`);
    return true;
  } catch (e) {
    toast(`${remote.name}: ${errorText(e)}`, 'error');
    return false;
  } finally {
    busy.delete(remote.id);
    delete state.progress[remote.id];
    notify('progress');
  }
}

export async function installFromSource(source) {
  const key = 'sideload';
  busy.add(key);
  try {
    const m = await invoke('module_install', { id: '', source });
    await refreshInstalled();
    toast(`${m.name} ${m.version} installed`);
    return m;
  } catch (e) {
    toast(errorText(e), 'error');
    return null;
  } finally {
    busy.delete(key);
  }
}

export async function updateAll(list) {
  let ok = 0;
  for (const r of list) if (await installModule(r, { quiet: true })) ok++;
  if (ok) toast(ok === 1 ? '1 module updated' : `${ok} modules updated`);
}

export async function removeModule(m) {
  const res = await confirmDialog({
    title: `Remove ${m.name}?`,
    body: 'The module and its shortcuts are removed from this device. You can install it again from the library.',
    confirm: 'Remove',
    danger: true,
    checkbox: 'Also delete the data this module saved',
  });
  if (!res.ok) return false;
  try {
    await invoke('module_uninstall', { id: m.id, purgeData: res.checked });
    await refreshInstalled();
    await refreshShortcuts();
    toast(`${m.name} removed`);
    return true;
  } catch (e) {
    toast(errorText(e), 'error');
    return false;
  }
}

export async function createShortcut(id, { quiet = false } = {}) {
  try {
    await invoke('shortcut_create', { id });
    await refreshShortcuts();
    if (!quiet) {
      toast(state.shortcutSupport.kind === 'homescreen' ? 'Confirm the shortcut on your home screen' : 'Shortcut added to your desktop');
    }
    return true;
  } catch (e) {
    if (!quiet) toast(errorText(e), 'error');
    return false;
  }
}

export async function removeShortcut(id) {
  try {
    await invoke('shortcut_remove', { id });
    await refreshShortcuts();
    toast('Shortcut removed');
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

export function shortcutLabel() {
  return state.shortcutSupport.kind === 'homescreen' ? 'Add to home screen' : 'Add desktop shortcut';
}
