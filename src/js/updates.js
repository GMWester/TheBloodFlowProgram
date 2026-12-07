// App update check shared by settings and startup.
import { invoke } from './api.js';
import { state, notify } from './state.js';
import { errorText } from './ui.js';

export async function checkForAppUpdate() {
  try {
    state.update = await invoke('app_update_check');
  } catch (e) {
    state.update = { error: `Could not check for updates: ${errorText(e)}` };
  }
  notify('update');
  return state.update;
}
