// Small DOM helpers: element builder, icons, toasts, menus, confirm dialog.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function icon(name, cls = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  if (cls) svg.setAttribute('class', cls);
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#' + name);
  svg.append(use);
  return svg;
}

export function logoMark(cls = 'mark') {
  const el = icon('logo', cls);
  el.setAttribute('viewBox', '0 0 282 285');
  return el;
}

export function toast(message, kind = 'info', ms = 3200) {
  const box = document.getElementById('toasts');
  const t = h('div', { class: 'toast' + (kind === 'error' ? ' error' : '') }, message);
  box.append(t);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => t.remove(), kind === 'error' ? ms * 1.8 : ms);
}

export function errorText(err) {
  if (!err) return 'Something went wrong';
  if (typeof err === 'string') return err;
  return err.message || String(err);
}

let openMenu = null;
export function closeMenu() {
  if (openMenu) {
    openMenu.remove();
    openMenu = null;
  }
}
document.addEventListener('pointerdown', (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
window.addEventListener('resize', closeMenu);

/** items: [{label, icon, action, danger}] or 'sep' */
export function showMenu(anchor, items) {
  closeMenu();
  const menu = h('div', { class: 'menu', role: 'menu' },
    items.map((it) => it === 'sep'
      ? h('hr')
      : h('button', {
          role: 'menuitem',
          class: it.danger ? 'danger' : '',
          onclick: () => { closeMenu(); it.action(); },
        }, it.icon ? icon(it.icon) : null, it.label)));
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = Math.min(r.right - mw, window.innerWidth - mw - 8);
  left = Math.max(8, left);
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
  openMenu = menu;
  menu.querySelector('button')?.focus();
}

/** Resolves {ok, checked}. `signal` (AbortSignal) closes it as if cancelled. */
export function confirmDialog({ title, body, confirm = 'Confirm', cancel = 'Cancel', danger = false, checkbox = null, signal = null }) {
  return new Promise((resolve) => {
    const box = checkbox ? h('input', { type: 'checkbox', id: 'dlg-check' }) : null;
    const dlg = h('dialog', {},
      h('h2', {}, title),
      body ? h('p', {}, body) : null,
      checkbox ? h('label', { class: 'check', for: 'dlg-check' }, box, checkbox) : null,
      h('div', { class: 'actions' },
        h('button', { class: 'btn quiet', value: 'cancel', onclick: () => dlg.close('cancel') }, cancel),
        h('button', { class: 'btn ' + (danger ? 'primary' : 'primary'), onclick: () => dlg.close('ok') }, confirm)));
    dlg.addEventListener('close', () => {
      resolve({ ok: dlg.returnValue === 'ok', checked: !!box?.checked });
      dlg.remove();
    });
    signal?.addEventListener('abort', () => dlg.open && dlg.close('cancel'));
    document.body.append(dlg);
    dlg.showModal();
  });
}

export function formatBytes(n) {
  if (!n && n !== 0) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}
