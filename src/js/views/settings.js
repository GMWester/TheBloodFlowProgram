// Settings: appearance (themes + custom colours), modules, updates, about.
import { h, icon, toast, errorText, formatBytes } from '../ui.js';
import { invoke, listen } from '../api.js';
import { state, saveSettings, refreshRegistry, moduleIconUrl } from '../state.js';
import { THEME_MODES, PALETTES, resolvePalette, isHex, paletteForScope } from '../theme.js';
import { colourEditor, scopedColours, themeCode, applyThemeCode } from './colors.js';
import { installFromSource } from '../actions.js';
import { checkForAppUpdate } from '../updates.js';
import { handlersFor, setDefaultHandler } from '../docs.js';

export function renderSettings(root, { applyTheme, applyNav, focusModule }) {
  const s = state.settings;
  const page = h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Settings'))));
  const wrap = h('div', { class: 'settings' });
  page.append(wrap);

  // ------------------------------------------------------------ appearance
  const themeGrid = h('div', { class: 'themes', role: 'radiogroup', 'aria-label': 'Theme' });
  const editorSlot = h('div');
  const drawThemes = () => {
    themeGrid.replaceChildren(...THEME_MODES.map((t) => {
      const checked = s.theme.mode === t.id;
      return h('button', {
        class: 'theme-card', role: 'radio', 'aria-checked': String(checked),
        onclick: () => { s.theme.mode = t.id; saveSettings(); applyTheme(); drawThemes(); drawEditor(); },
      }, preview(t.id), h('span', { class: 'name' }, t.label, icon('i-check')));
    }));
  };
  const drawEditor = () => editorSlot.replaceChildren(s.theme.mode === 'custom' ? colourEditor('app', () => { applyTheme(); drawThemes(); }) : '');
  drawThemes();
  drawEditor();
  const cornerRow = h('div');
  const drawCorner = () => cornerRow.replaceChildren(
    s.ui.nav === 'sidebar' ? '' : settingRow('Menu button corner', 'Where the menu button sits in compact mode.',
      segmented([['top-left', 'Top left'], ['top-right', 'Top right'], ['bottom-left', 'Bottom left'], ['bottom-right', 'Bottom right']], s.ui.corner, (v) => { s.ui.corner = v; saveSettings(); applyNav(); })));
  drawCorner();
  const navRows = h('div', {},
    settingRow('Navigation', 'Compact mode hides the sidebar behind one small menu button so modules get the whole screen. Automatic uses it on phones, tablets and narrow windows.',
      segmented([['auto', 'Automatic'], ['sidebar', 'Sidebar'], ['corner', 'Compact']], s.ui.nav, (v) => { s.ui.nav = v; saveSettings(); applyNav(); drawCorner(); })),
    cornerRow);
  const code = h('textarea', { class: 'input', spellcheck: 'false', 'aria-label': 'Theme code' });
  const codeBox = h('div', { class: 'field', hidden: true },
    h('label', {}, 'Theme code'),
    h('p', { class: 'small muted' }, 'Copy this to share your colours, or paste one and apply it.'),
    code,
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => {
      try { applyThemeCode(code.value); applyTheme(); drawThemes(); drawEditor(); drawScoped(); } catch { toast('That theme code is not valid', 'error'); }
    } }, 'Apply code')));
  const scopedSlot = h('div');
  const drawScoped = () => scopedSlot.replaceChildren(scopedColours(() => applyTheme()));
  drawScoped();
  const iconRow = appIconChooser();
  wrap.append(section('Appearance', 'Dark uses neutral greys. OLED black turns off unused pixels on OLED screens. Custom lets you pick every colour, and modules and widgets can have their own.',
    themeGrid, editorSlot, scopedSlot,
    h('div', { class: 'row' }, h('button', { class: 'btn quiet', onclick: () => { code.value = themeCode(); codeBox.hidden = !codeBox.hidden; } }, 'Share or paste a theme code')),
    codeBox, navRows, iconRow));

  // ------------------------------------------------------------ modules
  const sc = state.shortcutSupport;
  const scText = sc.kind === 'homescreen'
    ? 'Ask to pin a home-screen shortcut for each new module.'
    : 'Put a desktop and app-menu shortcut for each new module.';
  const regInput = h('input', { class: 'input', type: 'url', placeholder: state.info.registryUrl, value: s.modules.registryUrl || '' });
  const sideInput = h('input', { class: 'input', placeholder: 'https://… .zip, a .zip file path or a module folder' });
  const modulesBody = [
    h('div', {},
      sc.supported ? toggle('Add shortcuts for new modules', scText, s.modules.autoShortcut, (v) => { s.modules.autoShortcut = v; saveSettings(); }) : null,
      toggle('Update modules automatically', 'When the app starts, install new versions of your modules in the background.', s.modules.autoUpdate, (v) => { s.modules.autoUpdate = v; saveSettings(); })),
    h('div', { class: 'field' },
      h('label', {}, 'Module library address'),
      h('p', { class: 'small muted' }, 'Leave empty to use the official library. Forks and testers can point this at their own registry.json.'),
      h('div', { class: 'row' }, regInput,
        h('button', { class: 'btn', onclick: () => { s.modules.registryUrl = regInput.value.trim(); saveSettings(); state.registry = null; refreshRegistry(); toast('Library address saved'); } }, 'Save'),
        h('button', { class: 'btn quiet', onclick: () => { regInput.value = ''; s.modules.registryUrl = ''; saveSettings(); state.registry = null; refreshRegistry(); } }, 'Use official'))),
    h('div', { class: 'field' },
      h('label', {}, 'Install a module from a file or link'),
      h('p', { class: 'small muted' }, 'For module developers. Only install modules from people you trust.'),
      h('div', { class: 'row' }, sideInput,
        h('button', { class: 'btn', onclick: async () => { if (sideInput.value.trim() && await installFromSource(sideInput.value.trim())) sideInput.value = ''; } }, 'Install'))),
  ];
  if (!state.info.mobile) modulesBody.push(javaSection());
  if (state.widgetSupport.desktop) {
    const auto = toggle('Start BloodFlow when you sign in', 'Desktop widgets appear without opening the main window.', false, async (v) => {
      try { await invoke('autostart_set', { enabled: v }); } catch (e) { toast(errorText(e), 'error'); }
    });
    invoke('autostart_get').then((v) => { const c = auto.querySelector('input'); if (c) c.checked = !!v; }).catch(() => {});
    modulesBody[0].append(auto);
  }
  wrap.append(section('Modules', 'Modules are stored on this device and only load while open.', ...modulesBody));

  // ------------------------------------------------------------ files
  wrap.append(filesSection());

  // ------------------------------------------------------------ settings that modules add
  const withSettings = state.installed.filter((m) => Array.isArray(m.settings) && m.settings.some(validSetting));
  if (withSettings.length) {
    const groups = withSettings.map((m) => moduleGroup(m, m.id === focusModule));
    wrap.append(section('Module settings', 'Each installed module can add its own settings here. They are removed with the module.', h('div', { class: 'mod-settings' }, groups)));
  }

  // ------------------------------------------------------------ updates
  const updBox = h('div', { class: 'update-box' });
  const drawUpdate = () => updBox.replaceChildren(...updateBody(drawUpdate));
  drawUpdate();
  wrap.append(section('Updates', `You have version ${state.info.version}.`,
    h('div', {}, toggle('Check for updates when the app starts', null, s.updates.checkOnStart, (v) => { s.updates.checkOnStart = v; saveSettings(); })),
    updBox));

  // ------------------------------------------------------------ about
  const i = state.info;
  wrap.append(section('About', 'The BloodFlow Program by GMWester.',
    h('dl', { class: 'kv' },
      h('dt', {}, 'Version'), h('dd', {}, i.version),
      h('dt', {}, 'System'), h('dd', {}, `${i.platform} ${i.arch}`),
      h('dt', {}, 'Mode'), h('dd', {}, i.portable ? 'Portable (data stays next to the app)' : 'Installed'),
      h('dt', {}, 'Data folder'), h('dd', {}, i.dataDir),
      h('dt', {}, 'Licence'), h('dd', {}, 'The app: GMWester licence (see LICENSE). Modules: GNU GPL v2.0.')),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => invoke('open_url', { url: `https://github.com/${i.repository}` }) }, icon('i-external'), 'Project page'),
      h('button', { class: 'btn', onclick: () => invoke('open_url', { url: `https://github.com/${i.repository}/releases` }) }, icon('i-external'), 'All releases'))));

  root.replaceChildren(page);
}

/** Which modules may run programs, and the Java BloodFlow keeps for them (computers); empty when neither. */
function javaSection() {
  const box = h('div');
  const row = (label, hint, action, act) => settingRow(label, hint, h('button', { class: 'btn quiet', onclick: async (e) => {
    e.currentTarget.disabled = true;
    try { await act(); } catch (err) { toast(errorText(err), 'error'); }
    draw();
  } }, action));
  const draw = async () => {
    const [ids, javas] = await Promise.all([invoke('java_allowed_modules'), invoke('java_installed')]).catch(() => [[], []]);
    const rows = [
      ...ids.map((id) => row(`${state.installed.find((m) => m.id === id)?.name || id} may run programs`, 'It can start Java programs, which can do anything you can do.', 'Take back', () => invoke('java_allow', { id, allow: false }))),
      ...javas.map((j) => row(`Java ${j.major} for modules`, `Version ${j.version}, ${formatBytes(j.bytes)}. A module that needs it downloads it again.`, 'Remove', () => invoke('java_remove', { major: j.major }))),
    ];
    box.replaceChildren(...rows);
  };
  draw();
  return box;
}

const ICON_STYLES = [
  ['dark', 'Dark', '#262626'],
  ['light', 'Light', '#f2f2f3'],
  ['oled', 'OLED black', '#000000'],
  ['clear', 'See-through', null],
];

function appIconChooser() {
  const sup = state.iconSupport;
  if (!sup.supported) return '';
  const hint = {
    launcher: 'Changes the BloodFlow icon in your app list and home screen. Some launchers take a moment to update, and may remove the old icon from the home screen; add it again from the app list.',
    window: 'Changes the BloodFlow icon in the taskbar and window while the app runs. The installed shortcut keeps the original icon.',
    dock: 'Changes the BloodFlow icon in the Dock while the app runs.',
  }[sup.kind] || '';
  const grid = h('div', { class: 'icon-styles', role: 'radiogroup', 'aria-label': 'App icon' });
  const draw = () => grid.replaceChildren(...ICON_STYLES.filter(([k]) => k !== 'clear' || sup.transparent).map(([k, label, bg]) =>
    h('button', {
      class: 'icon-style', role: 'radio', 'aria-checked': String((state.settings.appIcon || 'dark') === k),
      onclick: async () => {
        state.settings.appIcon = k;
        saveSettings();
        draw();
        try { await invoke('app_icon_set', { style: k }); toast(`App icon set to ${label.toLowerCase()}`); } catch (e) { toast(errorText(e), 'error'); }
      },
    },
    h('span', { class: 'icon-swatch' + (bg ? '' : ' clear'), style: bg ? `background:${bg}` : '' }, h('img', { src: 'assets/logo.svg', alt: '' })),
    h('span', {}, label))));
  draw();
  return settingRow('App icon', hint, grid);
}

function validSetting(d) {
  return d && typeof d.key === 'string' && /^[A-Za-z0-9_.-]{1,48}$/.test(d.key) && ['toggle', 'select', 'number', 'text', 'color'].includes(d.type);
}

// Which module opens which files, and whether the system knows BloodFlow opens them.
function filesSection() {
  const s = state.settings;
  const body = h('div', {}, h('p', { class: 'small muted' }, 'Loading'));
  const draw = async () => {
    const st = await invoke('filetypes_status').catch(() => null);
    const rows = [];
    if (!state.info.mobile) {
      rows.push(toggle('Open files from other apps in a new window',
        'A file you open from the file manager while BloodFlow is open gets a window of its own (a window showing only BloodFlow\'s own pages is used instead). Off: it opens in the main window.',
        s.files?.newWindow !== false, (v) => { s.files.newWindow = v; saveSettings(); }));
    }
    // right-click entries modules add to the file manager (app 1.2.9, src-tauri/src/menus.rs)
    const ms = state.info.mobile ? null : await invoke('menus_status').catch(() => null);
    if (ms?.supported) {
      const where = state.info.platform === 'windows' ? ' On Windows 11 they are under Show more options.'
        : state.info.platform === 'macos' ? ' In Finder they are under Quick Actions.' : '';
      rows.push(toggle('Right-click menu entries',
        'Modules can add entries to the file manager\'s right-click menu, such as BloodZip\'s Extract here.' + where
          + (state.info.portable ? ' Portable copy: off by default so nothing is left on this computer.' : ''),
        s.files?.menu ?? !state.info.portable,
        (v) => { s.files = s.files || {}; s.files.menu = v; saveSettings(); setTimeout(() => invoke('menus_refresh').catch(() => {}), 300); }));
    }
    if (st?.supported) {
      const on = s.files?.register ?? !state.info.portable;
      rows.push(toggle('Let BloodFlow open files from the file manager',
        state.info.portable ? 'Portable copy: off by default so nothing is left on this computer.' : 'Double-clicking BloodFlow documents opens them here, BloodFlow appears under Open with for pictures, videos and 3D models, and file managers show previews.',
        on, (v) => { s.files.register = v; saveSettings(); setTimeout(() => invoke('filetypes_refresh').catch(() => {}), 300); }));
      if (st.canSetDefaults && on) {
        rows.push(makeAllDefaultRow(state.info.platform === 'windows'
          ? 'One click: BloodFlow opens every kind of file its modules handle. Types you once chose another app for stay protected by Windows: press Set default in the Windows page that opens.'
          : 'One click: BloodFlow opens every kind of file its modules handle (pictures, videos, music, 3D models and BloodFlow documents).'));
        const kinds = [['image', 'Pictures'], ['video', 'Videos'], ['model', '3D models'], ['audio', 'Audio']];
        rows.push(settingRow('Make BloodFlow the default app for', 'Your BloodFlow documents always open here. For other files you choose.',
          h('div', { class: 'row wrap' }, kinds.map(([k, label]) => h('button', {
            class: 'btn quiet',
            onclick: async () => {
              try { toast(await invoke('filetypes_make_default', { kinds: [k] })); } catch (e) { toast(errorText(e), 'error'); }
            },
          }, label)))));
      }
    } else if (state.info.platform === 'macos') {
      rows.push(h('p', { class: 'small muted' }, 'BloodFlow documents open here when double-clicked, and Finder shows their previews.'));
      if (st?.canSetDefaults) rows.push(makeAllDefaultRow('One click: BloodFlow opens every kind of file its modules handle (pictures, videos, music, 3D models and BloodFlow documents). Finder\'s Open With still offers the other apps.'));
    } else if (state.info.platform === 'android') {
      // Android lets each person pick the app ("Always" when it asks). When another app is
      // the default, its settings page is where that is undone.
      const kinds = [['image/jpeg', 'Pictures', 'a picture'], ['video/mp4', 'Videos', 'a video'], ['audio/mpeg', 'Audio', 'a song'], ['model/gltf-binary', '3D models', 'a 3D model']];
      // Android lets no app make itself the default: check every kind at once and show what to do
      rows.push(settingRow('BloodFlow for all supported files', 'Android lets only you choose the default app. This checks every kind of file at once and opens the settings of the app that has it now.',
        h('button', {
          class: 'btn',
          onclick: async () => {
            try {
              const found = [];
              for (const [mime, label] of kinds) found.push([label, await invoke('default_app', { mime }).catch(() => null)]);
              const others = found.filter(([, d]) => d?.state === 'other');
              const open = found.filter(([, d]) => d?.state !== 'bloodflow' && d?.state !== 'other');
              if (!others.length && !open.length) { toast('BloodFlow already opens all supported files.'); return; }
              const parts = [];
              if (others.length) parts.push(others.map(([l, d]) => `${d.app} opens ${l.toLowerCase()}`).join(', ') + `. On its page choose "Open by default" and "Clear defaults".`);
              if (open.length || others.length) parts.push('Then open one file of each kind and choose BloodFlow and Always.');
              toast(parts.join(' '));
              if (others.length) await invoke('open_app_settings', { package: others[0][1].package });
            } catch (e) { toast(errorText(e), 'error'); }
          },
        }, 'Check all')));
      rows.push(settingRow('Make BloodFlow the default app for', 'Android asks which app opens a file: choose BloodFlow and Always.',
        h('div', { class: 'row wrap' }, kinds.map(([mime, label, one]) => h('button', {
          class: 'btn quiet',
          onclick: async () => {
            try {
              const d = await invoke('default_app', { mime });
              if (d?.state === 'bloodflow') toast(`BloodFlow already opens ${label.toLowerCase()}.`);
              else if (d?.state === 'other') {
                toast(`${d.app} opens ${label.toLowerCase()} now. On its page choose "Set as default" (or "Open by default") and "Clear defaults". Then open ${one} and choose BloodFlow and Always.`);
                await invoke('open_app_settings', { package: d.package });
              } else toast(`Open ${one} in your file manager, choose BloodFlow, then Always.`);
            } catch (e) { toast(errorText(e), 'error'); }
          },
        }, label)))));
    } else if (state.info.mobile) {
      rows.push(h('p', { class: 'small muted' }, 'Choose BloodFlow when your device asks which app should open a file, or share files to BloodFlow.'));
    }
    // Default module per kind of file and per document type (only when there is a choice).
    // Without a choice files go to BleedingGallery first, which hands them on.
    const pick = (key, label, hint, hs) => {
      const sel = h('select', { class: 'input', onchange: (ev) => setDefaultHandler(key, ev.target.value || null) },
        h('option', { value: '' }, 'Automatic'),
        hs.map((x) => h('option', { value: x.module.id, selected: s.files?.defaults?.[key] === x.module.id }, `${x.module.name} (${x.role === 'viewer' ? 'view' : 'edit'})`)));
      return h('div', { class: 'set-row' }, h('div', { class: 'text' }, h('strong', {}, label), hint ? h('span', {}, hint) : null), h('div', { class: 'control' }, sel));
    };
    const SAMPLE = { image: ['photo.jpg', 'image/jpeg', 'Pictures'], video: ['clip.mp4', 'video/mp4', 'Videos'], audio: ['song.mp3', 'audio/mpeg', 'Audio'], model: ['model.glb', 'model/gltf-binary', '3D models'] };
    const kindRows = Object.entries(SAMPLE).map(([k, [name, mime, label]]) => {
      const hs = handlersFor({ name, mime, kind: k }, 'viewer');
      return hs.length > 1 ? pick(`kind:${k}`, label, 'All files of this kind', hs) : null;
    }).filter(Boolean);
    const exts = new Map();
    for (const m of state.installed) {
      for (const t of m.fileTypes || []) for (const e of t.extensions || []) exts.set(e, t.name);
      for (const e of m.opens?.extensions || []) if (!exts.has(e)) exts.set(e, '');
    }
    const extRows = [...exts.keys()].sort().map((e) => {
      const hs = handlersFor({ name: `x.${e}`, mime: '', kind: '' }, 'viewer');
      return hs.length > 1 ? pick(e, '.' + e, exts.get(e), hs) : null;
    }).filter(Boolean);
    if (kindRows.length || extRows.length) {
      rows.push(h('div', { class: 'field' }, h('label', {}, 'Which module opens files'),
        h('p', { class: 'small muted' }, 'Automatic: BleedingGallery shows them first, and from there you send them to another module. Without BleedingGallery the module that handles the file opens it.'),
        h('div', { class: 'file-defaults' }, ...kindRows, ...extRows)));
    }
    if (!rows.length) rows.push(h('p', { class: 'small muted' }, 'Install a module such as BleedingGallery or BloodGraphics to open files with BloodFlow.'));
    body.replaceChildren(...rows);
  };
  draw();
  return section('Files', 'Files you open with BloodFlow go to the module that handles them.', body);
}

/** The one-click button: BloodFlow becomes the default app for every supported file type. */
function makeAllDefaultRow(hint) {
  const out = h('p', { class: 'small muted', hidden: true });
  const btn = h('button', {
    class: 'btn primary',
    onclick: async () => {
      btn.disabled = true;
      try {
        const msg = await invoke('filetypes_make_default_all');
        out.textContent = msg; out.hidden = false;
        toast(msg);
      } catch (e) { out.textContent = errorText(e); out.hidden = false; toast(errorText(e), 'error'); }
      btn.disabled = false;
    },
  }, 'Make BloodFlow the default');
  return settingRow('Default app for all supported files', hint, h('div', {}, btn, out));
}

function settingRow(label, hint, control) {
  return h('div', { class: 'set-row' }, h('div', { class: 'text' }, h('strong', {}, label), hint ? h('span', {}, hint) : null), h('div', { class: 'control' }, control));
}

function segmented(options, value, onChange) {
  const wrap = h('div', { class: 'segmented', role: 'group' });
  const draw = (v) => wrap.replaceChildren(...options.map(([val, label]) =>
    h('button', { type: 'button', 'aria-pressed': String(val === v), onclick: () => { draw(val); onChange(val); } }, label)));
  draw(value);
  return wrap;
}

const SETTINGS_KEY = '__settings';

function moduleGroup(m, focus) {
  const decl = m.settings.filter(validSetting);
  const body = h('div', { class: 'mod-body' }, h('p', { class: 'small muted' }, 'Loading'));
  const group = h('details', { class: 'mod-group', id: `mset-${m.id}`, open: focus || null },
    h('summary', {}, h('img', { src: moduleIconUrl(m), alt: '' }), h('span', {}, m.name), h('span', { class: 'count' }, decl.length === 1 ? '1 setting' : `${decl.length} settings`)),
    body);
  if (focus) {
    setTimeout(() => {
      group.scrollIntoView({ block: 'start', behavior: 'smooth' });
      group.classList.add('flash');
      setTimeout(() => group.classList.remove('flash'), 1600);
    }, 60);
  }
  invoke('module_storage_read', { id: m.id }).then((storage) => {
    let saved = { ...(storage?.[SETTINGS_KEY] || {}) };
    const write = (key, value) => {
      saved = { ...saved, [key]: value };
      invoke('module_storage_write', { id: m.id, key: SETTINGS_KEY, value: saved }).catch((e) => toast(errorText(e), 'error'));
    };
    const current = (d) => (Object.prototype.hasOwnProperty.call(saved, d.key) ? saved[d.key] : d.default);
    const draw = () => {
      body.replaceChildren(
        ...decl.map((d) => settingRow(d.label || d.key, d.description || null, control(d, current(d), (v) => write(d.key, v)))),
        h('div', { class: 'row', style: 'padding-top:0.75rem' },
          h('button', { class: 'btn quiet', onclick: async () => {
            saved = {};
            await invoke('module_storage_write', { id: m.id, key: SETTINGS_KEY, value: null });
            draw();
            toast(`${m.name} settings reset`);
          } }, 'Reset to defaults'),
          h('a', { class: 'btn quiet', href: `#/run/${m.id}` }, `Open ${m.name}`)));
    };
    draw();
  }).catch((e) => body.replaceChildren(h('p', { class: 'small', style: 'color:var(--danger)' }, errorText(e))));
  return group;
}

function control(d, value, onChange) {
  const label = d.label || d.key;
  switch (d.type) {
    case 'toggle':
      return h('input', { class: 'switch', type: 'checkbox', role: 'switch', 'aria-label': label, checked: !!value, onchange: (e) => onChange(e.target.checked) });
    case 'select': {
      const opts = (d.options || []).map((o) => (typeof o === 'object' ? o : { value: o, label: String(o) }));
      return h('select', { class: 'input', 'aria-label': label, onchange: (e) => onChange(opts[e.target.selectedIndex]?.value) },
        opts.map((o) => h('option', { selected: o.value === value || null }, o.label ?? String(o.value))));
    }
    case 'number':
      return h('input', {
        class: 'input', type: 'number', 'aria-label': label, value: value ?? '', min: d.min ?? null, max: d.max ?? null, step: d.step ?? 'any',
        onchange: (e) => {
          let v = parseFloat(e.target.value);
          if (Number.isNaN(v)) v = d.default ?? 0;
          if (d.min !== undefined) v = Math.max(d.min, v);
          if (d.max !== undefined) v = Math.min(d.max, v);
          e.target.value = v;
          onChange(v);
        },
      });
    case 'color':
      return h('input', { type: 'color', 'aria-label': label, value: isHex(value) ? value : '#9a0202', oninput: (e) => onChange(e.target.value) });
    default:
      return h('input', { class: 'input', 'aria-label': label, value: value ?? '', placeholder: d.placeholder || null, maxlength: d.maxLength || 500, onchange: (e) => onChange(e.target.value) });
  }
}

function section(title, intro, ...body) {
  return h('section', { class: 'section' },
    h('header', {}, h('h2', {}, title), intro ? h('p', {}, intro) : null),
    h('div', { class: 'section-body' }, ...body));
}

function toggle(label, hint, value, onChange) {
  const id = 'sw-' + label.replace(/\W+/g, '-').toLowerCase();
  return h('div', { class: 'switch-row' },
    h('label', { class: 'text', for: id }, h('strong', {}, label), hint ? h('span', {}, hint) : null),
    h('input', { id, class: 'switch', type: 'checkbox', role: 'switch', checked: !!value, onchange: (e) => onChange(e.target.checked) }));
}

function preview(mode) {
  if (mode === 'system') return h('div', { class: 'preview split' });
  const p = mode === 'custom' ? paletteForScope({ ...state.settings.theme, mode: 'custom' }, 'app') : resolvePalette(PALETTES[mode], mode);
  return h('div', { class: 'preview', style: `background:${p.bg}` },
    h('div', { class: 'p-rail', style: `background:${p.surface};border-right:1px solid ${p.border}` },
      h('i', { style: `background:${p.accent};width:70%` }),
      h('i', { style: `background:${p.muted};width:85%;opacity:.6` }),
      h('i', { style: `background:${p.muted};width:60%;opacity:.6` })),
    h('div', { class: 'p-main' },
      ...[0, 1, 2, 3].map((n) => h('i', { style: `background:${p.surface};border-color:${p.border};--dot:${n % 2 ? p.accent2 : p.accent}` }))));
}

let checking = false;
let progressText = '';
function updateBody(redraw) {
  const u = state.update;
  const out = [];
  if (checking) out.push(h('div', { class: 'row muted' }, h('div', { class: 'progress indeterminate' }, h('i')), progressText || 'Checking for updates'));
  else if (u?.error) out.push(h('p', { class: 'small', style: 'color:var(--danger)' }, u.error));
  else if (u && !u.available) out.push(h('p', { class: 'muted' }, `You have the newest version (${u.current}).`));
  else if (u?.available) {
    out.push(h('p', {}, h('strong', {}, `Version ${u.latest} is available.`)));
    if (u.notes) out.push(h('div', { class: 'notes' }, u.notes));
    if (u.method === 'install') {
      const size = u.size ? ` (${(u.size / 1048576).toFixed(1)} MB)` : '';
      const hints = {
        updater: 'BloodFlow downloads the update, installs it and restarts.',
        apk: 'BloodFlow downloads the update and Android asks you to confirm it. The first time, allow BloodFlow to install apps. Your modules and data stay.',
        portable: 'BloodFlow downloads the new portable version and replaces this copy. Your BloodFlowData folder (modules and settings) stays.',
        nsis: 'BloodFlow downloads the installer, closes, updates and starts again.',
        msi: 'BloodFlow downloads the installer, closes, updates and starts again.',
        deb: 'BloodFlow downloads the package; your system asks for your password to install it.',
        rpm: 'BloodFlow downloads the package; your system asks for your password to install it.',
        appimage: 'BloodFlow downloads the new AppImage, replaces this one and restarts.',
        macapp: 'BloodFlow downloads the new app, replaces this one and restarts.',
      };
      out.push(h('p', { class: 'small muted' }, (hints[u.kind] || hints.updater) + size));
      out.push(h('div', { class: 'row' },
        h('button', { class: 'btn primary', disabled: checking, onclick: () => install(redraw) }, icon('i-download'), u.kind === 'updater' ? 'Install and restart' : 'Download and install'),
        u.releaseUrl ? h('button', { class: 'btn', onclick: () => invoke('open_url', { url: u.releaseUrl }) }, 'Release notes') : null));
    } else {
      // iPhone and iPad cannot install apps from inside an app.
      const hint = state.info.platform === 'ios'
        ? 'iPhone and iPad cannot install apps from inside another app. Download the new IPA and install it with AltStore or Sideloadly; your data stays.'
        : 'Download the new version and install it over this one.';
      out.push(h('p', { class: 'small muted' }, hint));
      out.push(h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: () => invoke('open_url', { url: u.url || u.releaseUrl }) }, icon('i-external'), 'Download'),
        u.releaseUrl && u.url !== u.releaseUrl ? h('button', { class: 'btn', onclick: () => invoke('open_url', { url: u.releaseUrl }) }, 'Release notes') : null));
    }
  }
  out.push(h('div', { class: 'row' }, h('button', { class: 'btn', disabled: checking, onclick: async () => { checking = true; progressText = ''; redraw(); await checkForAppUpdate(); checking = false; redraw(); } }, icon('i-reload'), 'Check for updates')));
  return out;
}

async function install(redraw) {
  checking = true;
  progressText = 'Downloading the update';
  redraw();
  const off = await listen('app-update-progress', (p) => {
    if (p.stage === 'verify') progressText = 'Checking the download';
    else if (p.stage === 'install') progressText = state.info.platform === 'android' ? 'Opening the Android installer' : 'Installing the update';
    else progressText = p.total ? `Downloading the update, ${Math.round((p.received / p.total) * 100)}%` : `Downloading the update, ${(p.received / 1048576).toFixed(1)} MB`;
    redraw();
  });
  try {
    await invoke('app_update_install');
  } catch (e) {
    toast(errorText(e), 'error');
  } finally {
    off();
    checking = false;
    redraw();
  }
}
