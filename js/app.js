// BleedingMaps — offline OpenStreetMap maps for The BloodFlow Program. GPL-2.0-only.
(async function () {
  'use strict';
  await BloodFlow.ready();
  const BM = window.BM, G = BM.geo, S = BloodFlow.storage;
  const $ = (id) => document.getElementById(id);
  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
    return el;
  };

  // ------------------------------------------------------------------ state
  let settings = await BloodFlow.settings.all();
  let regions = await S.get('regions', []);
  let favorites = await S.get('favorites', []);
  const view0 = await S.get('view', { lon: 15, lat: 35, z: 2.2 });
  let location = null;          // { lat, lon, accuracy, heading }
  let manualLocation = false;
  let follow = false;
  let stopWatch = null;
  let downloading = null;       // region id being downloaded
  let stopRequested = false;
  let panel = null;             // current panel id
  let selection = null;         // download bbox
  let pickTarget = null;        // 'from' | 'to' while choosing a point on the map
  let dismissedSuggest = false; // "offline map for this place" closed for this visit
  const directions = { from: { type: 'me' }, to: null, mode: settings.defaultMode || 'foot', result: null, nav: false, step: 0 };
  const units = () => settings.units || 'metric';
  const saveRegions = () => S.set('regions', regions);
  const saveFavorites = () => { S.set('favorites', favorites); map.setOverlay('favorites', favorites); };
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // ------------------------------------------------------------------ map
  const world = await fetch('data/world.json').then((r) => r.json());
  const index = () => regions.flatMap((r) => Object.values(r.tiles).filter((t) => t.done).map((t) => ({ key: t.key, region: r.id, bbox: t.bbox })));
  const scheme = () => (BloodFlow.theme.current() && BloodFlow.theme.current().scheme) || 'dark';
  const OFF = BM.offline;
  const blocks = (b, z) => OFF.blocksFor(b, z);
  const loadBlock = (e) => OFF.load(e);
  const map = new BM.MapView($('map'), {
    world, index, scheme, labels: settings.labels !== false, blocks, loadBlock,
    load: (e) => BloodFlow.files.read(`tiles/${e.region}/${e.key}.json`, 'json'),
    onTap, onLongPress,
    onMove: (v, byUser) => {
      if (byUser && follow) setFollow(false);
      clearTimeout(onMoveT);
      onMoveT = setTimeout(() => { S.set('view', v); suggestMap(); }, 500);
      drawScale();
    },
    onSelection: (b) => { selection = b; if (panel === 'download') drawDownloadStats(); },
    onRotate: (byUser) => { if (byUser && compassMode === 'heading') setCompassMode('free'); drawCompass(); },
  });
  let onMoveT = null;
  window.__bleedingmaps = { map, get searchPins() { return searchPins; } }; // for tests
  map.setView(view0.lon, view0.lat, view0.z);
  await OFF.init(map.world).catch((e) => BloodFlow.toast(`Country maps: ${e.message || e}`, { kind: 'error' }));
  OFF.onChange(() => { map.invalidate(); if (panel === 'areas') drawAreas(); if (panel === 'getmaps') drawGetMaps(); suggestMap(); });
  map.invalidate();
  const drawRegionsOverlay = () => map.setOverlay('regions', regions.map((r) => ({ bbox: r.bbox })));
  drawRegionsOverlay();
  map.setOverlay('favorites', favorites);
  BloodFlow.theme.onChange(() => map.redraw());

  function drawScale() {
    const v = map.getView();
    const mpp = (40075016.7 * Math.cos((v.lat * Math.PI) / 180)) / map.worldSize;
    const target = mpp * 90;
    const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 1e4, 2e4, 5e4, 1e5, 2e5, 5e5, 1e6, 2e6].find((n) => n >= target) || 2e6;
    $('scale').style.width = Math.round(nice / mpp) + 'px';
    $('scale').textContent = G.fmtDistance(nice, units());
  }
  drawScale();

  $('zin').addEventListener('click', () => map.zoomBy(2));
  $('zout').addEventListener('click', () => map.zoomBy(0.5));

  // ------------------------------------------------------------------ compass
  // The rose points to north on the map; tap: the map turns the way you face (heading up),
  // tap again (or turned by hand, tap): north up. Under it: which way the phone faces.
  let compassMode = 'north'; // 'north' | 'heading' | 'free'
  let heading = null, stopCompass = null, turnAnim = 0;
  const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  function drawCompass() {
    $('compass-rose').style.transform = `rotate(${-map.bearing}deg)`;
    $('compass').classList.toggle('heading', compassMode === 'heading');
    const deg = $('compass-deg');
    deg.hidden = heading === null;
    if (heading !== null) deg.textContent = `${Math.round(heading) % 360}° ${DIRS[Math.round(heading / 45) % 8]}`;
  }
  function setCompassMode(m) { compassMode = m; drawCompass(); }
  function turnTo(target) {
    cancelAnimationFrame(turnAnim);
    const from = map.bearing, diff = ((target - from + 540) % 360) - 180, t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 300), e = 1 - Math.pow(1 - k, 3);
      map.setBearing(from + diff * e);
      drawCompass();
      if (k < 1) turnAnim = requestAnimationFrame(step);
    };
    turnAnim = requestAnimationFrame(step);
  }
  /** Start the phone's compass (asked from a tap on iPhone/iPad): the arrow at your location follows it. */
  async function startCompass() {
    if (stopCompass) return true;
    // iPhone/iPad ask first (from this tap); other systems may answer without asking. Listen
    // in any case, and tell only when nothing comes and it was refused.
    const allowed = await BM.compass.ask();
    if (!allowed) setTimeout(() => { if (heading === null) BloodFlow.toast('The compass was not allowed. Allow motion and orientation access for BloodFlow to see which way you face.', { kind: 'error' }); }, 3000);
    stopCompass = BM.compass.watch((h) => {
      heading = h;
      if (location && !(location.speed > 2.5 && Number.isFinite(location.gpsHeading))) { location.heading = h; map.setOverlay('location', location); }
      if (compassMode === 'heading') { cancelAnimationFrame(turnAnim); map.setBearing(h); }
      drawCompass();
    });
    return true;
  }
  $('compass').addEventListener('click', async () => {
    if (compassMode === 'heading' || map.bearing !== 0) { setCompassMode('north'); turnTo(0); return; }
    if (!(await startCompass())) return;
    setCompassMode('heading');
    if (heading !== null) turnTo(heading);
    else setTimeout(() => { if (heading === null && compassMode === 'heading') { setCompassMode('north'); BloodFlow.toast('No compass found on this device.'); } }, 2500);
  });
  drawCompass();
  $('attribution').addEventListener('click', () => BloodFlow.openUrl('https://www.openstreetmap.org/copyright'));

  // ------------------------------------------------------------------ banner
  function banner(content, cls) {
    const b = $('banner');
    if (!content) { b.hidden = true; return; }
    b.hidden = false;
    b.className = 'banner' + (cls ? ' ' + cls : '');
    b.replaceChildren(...[].concat(content));
  }

  // ------------------------------------------------------------------ panels
  document.querySelectorAll('[data-panel]').forEach((b) => b.addEventListener('click', () => (panel === b.dataset.panel ? closePanel() : openPanel(b.dataset.panel))));
  $('panel-close').addEventListener('click', () => closePanel());

  function openPanel(id, title) {
    panel = id;
    $('panel').hidden = false;
    document.body.classList.add('panel-open');
    document.querySelectorAll('[data-panel]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.panel === id)));
    $('panel-title').textContent = title || { areas: 'Offline maps', getmaps: 'Download maps', download: 'Download a detailed area', saved: 'Saved places', directions: 'Directions', info: 'Place' }[id] || '';
    if (id !== 'download' && selection) { selection = null; map.overlays.selectionEditable = false; map.setOverlay('selection', null); }
    ({ areas: drawAreas, getmaps: drawGetMaps, download: drawDownload, saved: drawSaved, directions: () => drawDirections(directions.to ? undefined : 'to') }[id] || (() => {}))();
  }
  function closePanel() {
    panel = null;
    $('panel').hidden = true;
    document.body.classList.remove('panel-open');
    document.querySelectorAll('[data-panel]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    if (selection) { selection = null; map.overlays.selectionEditable = false; map.setOverlay('selection', null); }
    map.setOverlay('pin', null);
    if (searchPins) { searchPins.chosen = -1; highlightPin(-1); }
  }
  const body = (...kids) => $('panel-body').replaceChildren(...kids.flat(Infinity).filter(Boolean));

  // ------------------------------------------------------------------ offline areas
  const regionStatus = (r) => {
    const tiles = Object.values(r.tiles);
    const done = tiles.filter((t) => t.done).length;
    if (downloading === r.id) return { text: `Downloading ${done} of ${tiles.length}`, progress: done / tiles.length };
    if (r.error) return { text: `Stopped: ${r.error}`, progress: done / tiles.length, error: true };
    if (done < tiles.length) return { text: `Paused at ${done} of ${tiles.length}`, progress: done / tiles.length };
    const date = new Date(r.updated || r.created).toLocaleDateString();
    return { text: `${G.fmtBytes(r.bytes || 0)}, updated ${date}${r.changes ? `, ${r.changes} changes on OpenStreetMap since` : ''}`, progress: null };
  };

  async function drawAreas() {
    const usage = await BloodFlow.files.usage().catch(() => 0);
    const items = regions.map((r) => {
      const st = regionStatus(r);
      const done = Object.values(r.tiles).every((t) => t.done);
      const cats = r.cats.map((id) => BM.CATEGORIES.find((c) => c.id === id)?.label).filter(Boolean);
      return h('li', { class: 'item' },
        h('span', { class: 'ic' }, '🗺'),
        h('span', { class: 't' }, r.name),
        h('span'),
        h('span', { class: 's' + (st.error ? ' danger' : '') }, st.text),
        st.progress !== null ? h('div', { class: 'progress' }, h('i', { style: `width:${Math.round(st.progress * 100)}%` })) : null,
        h('span', { class: 's' }, cats.length > 4 ? `${cats.slice(0, 4).join(', ')} and ${cats.length - 4} more` : cats.join(', ')),
        h('div', { class: 'acts' },
          h('button', { class: 'bf-btn btn-s', onclick: () => { map.fitBounds(r.bbox); if (window.innerWidth < 720) closePanel(); } }, 'Show'),
          downloading === r.id
            ? h('button', { class: 'bf-btn btn-s', onclick: () => { stopRequested = true; } }, 'Pause')
            : !done ? h('button', { class: 'bf-btn btn-s primary', onclick: () => startDownload(r) }, 'Resume') : null,
          done && downloading !== r.id ? h('button', { class: 'bf-btn btn-s' + (r.changes ? ' primary' : ''), onclick: () => updateRegion(r) }, r.changes ? 'Update now' : 'Update') : null,
          h('button', { class: 'bf-btn btn-s quiet', onclick: () => { const n = prompt('Name of this area', r.name); if (n && n.trim()) { r.name = n.trim(); saveRegions(); drawAreas(); } } }, 'Rename'),
          h('button', { class: 'bf-btn btn-s quiet danger', onclick: () => deleteRegion(r) }, 'Delete')));
    });
    const mine = OFF.list();
    body(
      h('p', { class: 'muted small' }, 'Download a country or region, or a part of a big one: about as small as other offline map apps (Sweden 792 MB, or a part of 86–231 MB). They work without internet, with search and directions.'),
      h('div', { class: 'row' },
        h('button', { class: 'bf-btn primary', onclick: () => openPanel('getmaps') }, 'Download maps'),
        mine.length || regions.length ? h('button', { class: 'bf-btn', onclick: () => checkUpdates(true) }, 'Check for map updates') : null),
      mine.length ? h('ul', { class: 'list' }, mine.map(countryItem)) : h('p', { class: 'muted' }, 'No country or region maps yet.'),
      h('h4', {}, 'Detailed areas'),
      h('p', { class: 'muted small' }, 'Every detail OpenStreetMap has for a small area you draw (opening hours, phone numbers, all tags), downloaded live and updated part by part.'),
      h('div', { class: 'row' }, h('button', { class: 'bf-btn', onclick: () => openPanel('download') }, 'Download a detailed area')),
      regions.length ? h('ul', { class: 'list' }, items) : null,
      h('p', { class: 'muted small' }, `Offline maps use ${G.fmtBytes(usage)} on this device. Map data © OpenStreetMap contributors (ODbL); country maps by the Mapsforge project (download.mapsforge.org).`));
  }

  // ------------------------------------------------------------------ country and region maps
  function countryItem(m) {
    const act = OFF.active();
    const busy = act && act.id === m.id;
    const status = busy ? `Downloading ${m.progress ? Math.round(m.progress * 100) + ' %' : '…'} of ${G.fmtBytes(m.size || 0)}`
      : m.state === 'done' ? `${G.fmtBytes(m.size || 0)}, map of ${new Date(m.date || m.created).toLocaleDateString()}${m.newer ? ', a newer map is available' : ''}${indexProgress.has(m.id) ? `, preparing search ${Math.round(indexProgress.get(m.id) * 100)} %` : ''}`
        : m.state === 'error' ? `Stopped: ${m.error}` : `Not finished (${G.fmtBytes(m.size || 0)})`;
    return h('li', { class: 'item' },
      h('span', { class: 'ic' }, '🗺'),
      h('span', { class: 't' }, m.name),
      h('span'),
      h('span', { class: 's' + (m.state === 'error' ? ' danger' : '') }, status),
      busy ? h('div', { class: 'progress' }, h('i', { style: `width:${Math.round((m.progress || 0) * 100)}%` })) : null,
      h('div', { class: 'acts' },
        h('button', { class: 'bf-btn btn-s', onclick: () => { map.fitBounds(m.bbox); if (window.innerWidth < 720) closePanel(); } }, 'Show'),
        busy ? h('button', { class: 'bf-btn btn-s', onclick: () => OFF.cancel() }, 'Stop')
          : m.state !== 'done' ? h('button', { class: 'bf-btn btn-s primary', onclick: () => getMap(m.path, m.part ?? null) }, 'Continue')
            : h('button', { class: 'bf-btn btn-s' + (m.newer ? ' primary' : ''), onclick: () => updateCountry(m) }, m.newer ? 'Update now' : 'Update'),
        h('button', { class: 'bf-btn btn-s quiet danger', onclick: async () => { if (confirm(`Delete the map "${m.name}"?`)) { await OFF.remove(m); BloodFlow.toast(`${m.name} deleted`); } } }, 'Delete')));
  }

  async function getMap(path, part) {
    const name = part === null ? OFF.nameOf(path) : OFF.partName(path, part);
    if (panel !== 'areas') openPanel('areas');
    const off = OFF.onChange(() => {
      const a = OFF.active();
      if (!a) return;
      const m = OFF.list().find((x) => x.id === a.id);
      banner([h('div', { class: 'txt' }, h('b', {}, name), h('span', {}, `Downloading ${m && m.progress ? Math.round(m.progress * 100) + ' %' : '…'}${m && m.size ? ` of ${G.fmtBytes(m.size)}` : ''}`)),
        h('button', { class: 'bf-btn btn-s', onclick: () => OFF.cancel() }, 'Stop')]);
    });
    try {
      await OFF.download(path, part);
      banner(null);
      BloodFlow.toast(`${name} is ready to use offline`);
      graphCache.clear();
      mfPlaces.clear();
      indexMaps();
    } catch (e) {
      banner(null);
      if ((e.message || '') !== 'cancelled') BloodFlow.toast(`${name}: ${e.message || e}`, { kind: 'error' });
    } finally { off(); }
  }

  async function updateCountry(m) {
    try {
      await OFF.update(m);
      BloodFlow.toast(`${m.name} is up to date`);
      graphCache.clear();
      mfPlaces.clear();
    } catch (e) { if ((e.message || '') !== 'cancelled') BloodFlow.toast(e.message || String(e), { kind: 'error' }); }
  }

  let gmFilter = '';
  let gmOpen = new Set();
  function drawGetMaps() {
    const v = map.getView();
    const here = OFF.covering(v.lon, v.lat).slice(0, 6);
    const have = new Set(OFF.list().map((m) => m.id));
    const idOf = (path, part) => (part === null ? path : `${path}#${part + 1}`);
    const row = (path, part, name, size, sub) => h('li', { class: 'item' },
      h('span', { class: 'ic' }, part === null ? '🗺' : '◧'),
      h('span', { class: 't' }, name),
      h('span', { class: 'small muted' }, G.fmtBytes(size)),
      sub ? h('span', { class: 's' }, sub) : null,
      h('div', { class: 'acts' },
        have.has(idOf(path, part)) ? h('span', { class: 'small muted' }, 'Downloaded')
          : h('button', { class: 'bf-btn btn-s primary', disabled: OFF.active() ? true : null, onclick: () => getMap(path, part) }, 'Download'),
        h('button', { class: 'bf-btn btn-s quiet', onclick: () => { const e = OFF.catalog().maps[path]; const p = part === null ? null : e.parts[part]; map.fitBounds(p ? [e.bbox[0], p[0], e.bbox[2], p[1]] : e.bbox); if (window.innerWidth < 720) closePanel(); } }, 'Show')));
    const mapEntry = (it) => {
      const kids = [];
      if (it.parts) it.parts.forEach((p, i) => kids.push(row(it.path, i, OFF.partName(it.path, i), p[2])));
      for (const c of it.children || []) {
        kids.push(row(c.path, null, c.name, c.size, c.parts ? `${c.parts.length} parts` : null));
        if (c.parts && gmOpen.has(c.path)) c.parts.forEach((p, i) => kids.push(row(c.path, i, OFF.partName(c.path, i), p[2])));
      }
      const open = gmOpen.has(it.path) || !!gmFilter;
      return [
        h('li', { class: 'item' },
          h('span', { class: 'ic' }, it.folder ? '📁' : '🗺'),
          h('span', { class: 't' }, it.name),
          h('span', { class: 'small muted' }, it.folder ? '' : G.fmtBytes(it.size)),
          h('span', { class: 's' }, [it.parts ? `${it.parts.length} parts` : '', it.children && it.children.length ? `${it.children.length} regions` : ''].filter(Boolean).join(', ')),
          h('div', { class: 'acts' },
            !it.folder ? (have.has(it.path) ? h('span', { class: 'small muted' }, 'Downloaded') : h('button', { class: 'bf-btn btn-s primary', disabled: OFF.active() ? true : null, onclick: () => getMap(it.path, null) }, it.parts || (it.children && it.children.length) ? 'Download all' : 'Download')) : null,
            kids.length ? h('button', { class: 'bf-btn btn-s quiet', onclick: () => { if (gmOpen.has(it.path)) gmOpen.delete(it.path); else gmOpen.add(it.path); drawGetMaps(); } }, open ? 'Hide parts' : it.parts ? 'Parts' : 'Regions') : null)),
        open ? h('ul', { class: 'list sub' }, kids) : null];
    };
    const q = gmFilter.trim().toLowerCase();
    const groups = OFF.tree().map((g) => {
      const items = g.items.filter((it) => !q || it.name.toLowerCase().includes(q) || (it.children || []).some((c) => c.name.toLowerCase().includes(q)));
      if (!items.length) return null;
      const open = gmOpen.has('@' + g.name) || !!q;
      return [h('button', { class: 'group', 'aria-expanded': String(open), onclick: () => { if (gmOpen.has('@' + g.name)) gmOpen.delete('@' + g.name); else gmOpen.add('@' + g.name); drawGetMaps(); } }, `${open ? '▾' : '▸'} ${g.name}`, h('span', { class: 'small muted' }, ` ${items.length}`)),
        open ? h('ul', { class: 'list' }, items.map(mapEntry)) : null];
    });
    body(
      h('p', { class: 'muted small' }, 'Countries and regions from OpenStreetMap, ready made by the Mapsforge project. Big ones also come in parts, so you only download what you need.'),
      h('input', { class: 'bf-input', type: 'search', placeholder: 'Find a country or region', value: gmFilter, oninput: (e) => { gmFilter = e.target.value; clearTimeout(drawGetMaps.t); drawGetMaps.t = setTimeout(() => { drawGetMaps(); const i = $('panel-body').querySelector('input[type=search]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 200); } }),
      here.length && !q ? [h('h4', {}, 'For the place on the map'), h('ul', { class: 'list' }, here.map((c) => row(c.path, c.part, c.name, c.size, c.part === null ? OFF.folderOf(c.path) : null)))] : null,
      !q ? h('h4', {}, 'All countries and regions') : null,
      groups.filter(Boolean),
      h('p', { class: 'muted small' }, `Map list of ${new Date(OFF.catalog().made * 1000).toLocaleDateString()}; maps are updated about once a month.`));
  }

  // Search everywhere in a map: its names are gathered once, in the background.
  const indexProgress = new Map();
  let indexing = false;
  async function indexMaps() {
    if (indexing) return;
    indexing = true;
    for (const m of OFF.list()) {
      if (m.state !== 'done' || OFF.indexed(m)) continue;
      while (OFF.active()) await new Promise((r) => setTimeout(r, 5000));
      try {
        indexProgress.set(m.id, 0);
        let last = 0;
        await OFF.index(m, (f) => { indexProgress.set(m.id, f); if (panel === 'areas' && Date.now() - last > 1500) { last = Date.now(); drawAreas(); } });
        mfPlaces.delete(m.id);
      } catch (e) { console.warn('index', m.id, e); }
      indexProgress.delete(m.id);
      if (panel === 'areas') drawAreas();
    }
    indexing = false;
  }
  setTimeout(indexMaps, 6000);

  /** Offer the map for the place being looked at when there is none. */
  function suggestMap() {
    const el = $('suggest');
    if (!el) return;
    const v = map.getView();
    const covered = OFF.list().some((m) => m.state === 'done' && G.bboxContains(m.bbox, v.lon, v.lat)) || regions.some((r) => G.bboxContains(r.bbox, v.lon, v.lat));
    if (covered || v.z < 7 || OFF.active() || dismissedSuggest) { el.hidden = true; return; }
    const c = OFF.covering(v.lon, v.lat);
    if (!c.length) { el.hidden = true; return; }
    const best = c.find((x) => x.part !== null) || c[0];
    el.hidden = false;
    el.replaceChildren(
      h('span', {}, `Offline map: ${best.name}, ${G.fmtBytes(best.size)}`),
      h('button', { class: 'bf-btn btn-s primary', onclick: () => getMap(best.path, best.part) }, 'Download'),
      h('button', { class: 'bf-btn btn-s quiet', onclick: () => openPanel('getmaps') }, 'More'),
      h('button', { class: 'bf-btn btn-s quiet', 'aria-label': 'Not now', onclick: () => { dismissedSuggest = true; el.hidden = true; } }, '×'));
  }


  async function deleteRegion(r) {
    if (!confirm(`Delete the offline map "${r.name}"?`)) return;
    if (downloading === r.id) { stopRequested = true; await new Promise((res) => setTimeout(res, 300)); }
    regions = regions.filter((x) => x !== r);
    saveRegions();
    await BloodFlow.files.remove(`tiles/${r.id}`).catch(() => {});
    await BloodFlow.files.remove(`regions/${r.id}`).catch(() => {});
    namesCache.delete(r.id);
    graphCache.clear();
    map.invalidate();
    drawRegionsOverlay();
    drawAreas();
    BloodFlow.toast(`${r.name} deleted`);
  }

  // ------------------------------------------------------------------ download an area
  let chosenCats = (await S.get('lastCats', null)) || BM.CATEGORIES.filter((c) => c.def).map((c) => c.id);
  let areaName = '';

  function defaultSelection() {
    const b = map.viewBBox();
    const dx = (b[2] - b[0]) * 0.15, dy = (b[3] - b[1]) * 0.15;
    return [b[0] + dx, b[1] + dy, b[2] - dx, b[3] - dy].map((v) => +v.toFixed(5));
  }

  function nearestPlaceName(lon, lat) {
    let best = null, bd = Infinity;
    for (const p of world.places) {
      const d = G.distance(lat, lon, p[2], p[1]);
      if (d < bd) { bd = d; best = p[0]; }
    }
    return bd < 60000 ? best : '';
  }

  function drawDownload() {
    if (!selection) selection = defaultSelection();
    map.overlays.selectionEditable = true;
    map.setOverlay('selection', selection);
    if (!areaName) areaName = nearestPlaceName((selection[0] + selection[2]) / 2, (selection[1] + selection[3]) / 2) || `Area ${regions.length + 1}`;
    const catsEl = h('div', { class: 'cats' }, BM.CATEGORIES.map((c) =>
      h('label', { class: 'cat' },
        h('input', { type: 'checkbox', checked: chosenCats.includes(c.id) || null, onchange: (e) => { chosenCats = e.target.checked ? [...new Set([...chosenCats, c.id])] : chosenCats.filter((x) => x !== c.id); drawDownloadStats(); } }),
        h('b', {}, c.label), h('span', {}, c.hint))));
    const around = (km) => {
      if (!location) return BloodFlow.toast('Turn on your location first (the target button)', { kind: 'error' });
      const dLat = km / 111.32, dLon = km / (111.32 * Math.cos((location.lat * Math.PI) / 180));
      selection = [location.lon - dLon, location.lat - dLat, location.lon + dLon, location.lat + dLat].map((v) => +v.toFixed(5));
      map.setOverlay('selection', selection);
      map.fitBounds(selection, 60);
      areaName = nearestPlaceName(location.lon, location.lat) || areaName;
      drawDownload();
    };
    body(
      h('p', { class: 'muted small' }, 'Drag the orange box or its corners to choose the area.'),
      h('div', { class: 'row' },
        h('button', { class: 'bf-btn btn-s', onclick: () => { selection = defaultSelection(); map.setOverlay('selection', selection); drawDownloadStats(); } }, 'Visible area'),
        h('button', { class: 'bf-btn btn-s', onclick: () => around(2) }, 'Around me, 2 km'),
        h('button', { class: 'bf-btn btn-s', onclick: () => around(5) }, '5 km'),
        h('button', { class: 'bf-btn btn-s', onclick: () => around(20) }, '20 km')),
      h('div', { class: 'stats', id: 'dl-stats' }),
      h('label', { class: 'small muted', for: 'area-name' }, 'Name'),
      h('input', { class: 'bf-input', id: 'area-name', value: areaName, oninput: (e) => { areaName = e.target.value; } }),
      h('div', { class: 'row' },
        h('b', { style: 'flex:1' }, 'Map data to download'),
        h('button', { class: 'bf-btn btn-s quiet', onclick: () => { chosenCats = BM.CATEGORIES.filter((c) => c.def).map((c) => c.id); drawDownload(); } }, 'Recommended'),
        h('button', { class: 'bf-btn btn-s quiet', onclick: () => { chosenCats = BM.CATEGORIES.map((c) => c.id); drawDownload(); } }, 'Everything')),
      catsEl,
      h('div', { class: 'row' },
        h('button', { class: 'bf-btn primary', id: 'dl-start', onclick: createRegion }, 'Download'),
        h('button', { class: 'bf-btn quiet', onclick: () => openPanel('areas') }, 'Cancel')));
    drawDownloadStats();
  }

  function planFor(bbox, cats) {
    const step = BM.tileStep(cats);
    return { step, tiles: G.tileGrid(bbox, step) };
  }

  function drawDownloadStats() {
    const el = $('dl-stats');
    if (!el || !selection) return;
    const area = G.bboxAreaKm2(selection);
    const plan = planFor(selection, chosenCats);
    const weight = chosenCats.reduce((s, id) => s + (BM.CATEGORIES.find((c) => c.id === id)?.weight || 0), 0);
    const estimate = area * weight * 0.02 * 1048576; // generous: dense city centres
    const tooBig = plan.tiles.length > 900;
    const noRouting = !chosenCats.includes('roads') && !chosenCats.includes('paths');
    el.replaceChildren(...[
      h('div', {}, `${area < 10 ? area.toFixed(1) : Math.round(area).toLocaleString()} km² in ${plan.tiles.length} parts, up to about ${G.fmtBytes(estimate)}`),
      tooBig ? h('div', { class: 'warn' }, 'That is too big for this much detail. Choose a smaller area or fewer kinds of data.') : null,
      !chosenCats.length ? h('div', { class: 'warn' }, 'Choose at least one kind of map data.') : null,
      noRouting ? h('div', { class: 'muted small' }, 'Directions need Roads and streets or Footpaths and cycleways.') : null].filter(Boolean));
    const start = $('dl-start');
    if (start) start.disabled = tooBig || !chosenCats.length;
  }

  function createRegion() {
    const plan = planFor(selection, chosenCats);
    const r = {
      id: newId(), name: (areaName || 'Area').trim(), bbox: selection.slice(), cats: chosenCats.slice(), step: plan.step,
      created: Date.now(), updated: Date.now(), bytes: 0,
      tiles: Object.fromEntries(plan.tiles.map((t) => [t.key, { key: t.key, bbox: t.bbox, done: false, bytes: 0, ts: null }])),
    };
    S.set('lastCats', chosenCats);
    regions.push(r);
    saveRegions();
    areaName = '';
    selection = null;
    map.overlays.selectionEditable = false;
    map.setOverlay('selection', null);
    drawRegionsOverlay();
    openPanel('areas');
    startDownload(r);
  }

  async function startDownload(r) {
    if (downloading) return BloodFlow.toast('Another area is downloading; it continues first', { kind: 'error' });
    downloading = r.id;
    stopRequested = false;
    delete r.error;
    if (panel === 'areas') drawAreas();
    const total = () => Object.keys(r.tiles).length;
    const done = () => Object.values(r.tiles).filter((t) => t.done).length;
    let received = 0;
    const offProgress = BloodFlow.files.onProgress((p) => { if (p.name === 'tmp/overpass.json') received = p.received; });
    const result = await BM.downloadRegion(r, settings, {
      shouldStop: () => stopRequested,
      save: (reg) => { saveRegions(); if (panel === 'areas') drawAreas(); },
      onProgress: (reg, info) => {
        const msg = info.stage === 'busy' ? `Map server busy, waiting ${info.wait} s` : info.stage === 'retry' ? `Connection problem, retrying in ${info.wait} s` : info.stage === 'process' ? `Saving part ${done() + 1} of ${total()}` : `Downloading part ${done() + 1} of ${total()}${received ? ` (${G.fmtBytes(received)})` : ''}`;
        banner([h('div', { class: 'txt' }, h('b', {}, r.name), h('span', {}, msg)), h('button', { class: 'bf-btn btn-s', onclick: () => { stopRequested = true; } }, 'Pause')]);
        if (info.stage === 'done') { map.invalidate(); if (panel === 'areas') drawAreas(); }
      },
    }).catch((e) => { r.error = e.message || String(e); return 'error'; });
    offProgress();
    downloading = null;
    namesCache.delete(r.id);
    graphCache.clear();
    saveRegions();
    map.invalidate();
    banner(null);
    if (result === 'done') BloodFlow.toast(`${r.name} is ready to use offline`);
    else if (result === 'error') BloodFlow.toast(`${r.name}: ${r.error}`, { kind: 'error' });
    if (panel === 'areas') drawAreas();
  }

  // ------------------------------------------------------------------ map updates
  async function checkUpdates(manual) {
    if (!regions.length && !OFF.list().length) return;
    let found = 0;
    for (const u of await OFF.checkUpdates().catch(() => [])) { u.m.newer = u.date; found++; }
    if (manual) banner(h('div', { class: 'txt' }, h('b', {}, 'Checking OpenStreetMap for changes…')));
    for (const r of regions) {
      if (!Object.values(r.tiles).every((t) => t.done)) continue;
      try {
        r.changes = await BM.checkRegion(r, settings);
        if (r.changes) found++;
      } catch (e) {
        if (manual) { banner(null); return BloodFlow.toast(e.message, { kind: 'error' }); }
        return;
      }
    }
    await S.set('lastUpdateCheck', Date.now());
    saveRegions();
    if (panel === 'areas') drawAreas();
    if (found) {
      banner([h('div', { class: 'txt' }, h('b', {}, 'Map updates available'), h('span', {}, found === 1 ? '1 offline map has a newer version.' : `${found} offline maps have newer versions.`)),
        h('button', { class: 'bf-btn btn-s primary', onclick: () => { banner(null); openPanel('areas'); } }, 'Show')]);
    } else if (manual) {
      banner(h('div', { class: 'txt' }, h('b', {}, 'Your offline maps are up to date')));
      setTimeout(() => banner(null), 3000);
    }
  }

  async function updateRegion(r) {
    banner(h('div', { class: 'txt' }, h('b', {}, `Checking ${r.name}`), h('span', {}, 'Finding the parts that changed…')));
    try {
      const n = await BM.markChangedTiles(r, settings, () => {});
      r.changes = 0;
      saveRegions();
      banner(null);
      if (!n) return BloodFlow.toast(`${r.name} is up to date`);
      BloodFlow.toast(`${n} part${n === 1 ? '' : 's'} of ${r.name} changed; downloading`);
      startDownload(r);
    } catch (e) {
      banner(null);
      BloodFlow.toast(e.message, { kind: 'error' });
    }
  }

  // ------------------------------------------------------------------ location
  function setFollow(on) {
    follow = on;
    $('locate').classList.toggle('follow', on);
  }
  async function startLocation() {
    if (stopWatch) return;
    $('locate').setAttribute('aria-pressed', 'true');
    try {
      stopWatch = await BloodFlow.location.watch((pos, err) => {
        if (err) { if (!location) BloodFlow.toast(`${err} You can also long-press the map and choose "I'm here".`, { kind: 'error' }); return; }
        manualLocation = false;
        onLocation(pos);
      }, { highAccuracy: settings.highAccuracy !== false });
    } catch (e) {
      stopWatch = null;
      $('locate').setAttribute('aria-pressed', 'false');
      BloodFlow.toast(`${e.message || e} You can also long-press the map and choose "I'm here".`, { kind: 'error' });
    }
  }
  function onLocation(pos) {
    const first = !location;
    // which way you face: the compass, or the GPS course while moving fast (driving, cycling)
    const gpsHeading = Number.isFinite(pos.heading) ? pos.heading : null, speed = Number.isFinite(pos.speed) ? pos.speed : 0;
    location = { lat: pos.lat, lon: pos.lon, accuracy: pos.accuracy, speed, gpsHeading, heading: speed > 2.5 && gpsHeading !== null ? gpsHeading : heading !== null ? heading : gpsHeading };
    map.setOverlay('location', location);
    if (follow || first) { const v = map.getView(); map.setView(location.lon, location.lat, first ? Math.max(v.z, 16) : v.z); if (first) setFollow(true); }
    if (directions.nav) navTick();
    if (directions.waiting && directions.to) { directions.waiting = false; findRoute(); }
    pushWidget();
  }
  $('locate').addEventListener('click', async () => {
    startCompass(); // from this tap: iPhone/iPad ask for the compass here
    if (!stopWatch && !manualLocation) { setFollow(true); await startLocation(); return; }
    if (location) { setFollow(true); map.setView(location.lon, location.lat, Math.max(map.getView().z, 16)); }
  });

  // Android home-screen widget: a picture of the map around you (sent now and then).
  let lastPush = 0, lastPushPos = null;
  async function pushWidget() {
    if (!location) return;
    const moved = lastPushPos ? G.distance(lastPushPos.lat, lastPushPos.lon, location.lat, location.lon) : Infinity;
    if (Date.now() - lastPush < 90000 && moved < 150) return;
    lastPush = Date.now();
    lastPushPos = { ...location };
    try {
      const image = await snapshot(location, Number(settings.widgetZoom) || 16);
      BloodFlow.widgets.update('around-me', { title: 'Around you', subtitle: nearestName(location) || G.fmtCoord(location.lat, location.lon), image });
    } catch { /* not important */ }
  }
  let snapView = null;
  async function snapshot(loc, z) {
    if (!snapView) {
      const holder = h('div', { style: 'position:absolute;left:-10000px;top:0;width:400px;height:200px' }, h('canvas'));
      document.body.append(holder);
      snapView = new BM.MapView(holder.firstChild, { world, index, scheme, labels: true, interactive: false, blocks, loadBlock, load: (e) => BloodFlow.files.read(`tiles/${e.region}/${e.key}.json`, 'json') });
    }
    snapView.overlays.location = { lat: loc.lat, lon: loc.lon };
    snapView.setView(loc.lon, loc.lat, z);
    for (let i = 0; i < 30 && (snapView.tilesForDraw(), snapView.loading.size); i++) await new Promise((r) => setTimeout(r, 100));
    snapView.draw(true);
    return snapView.canvas.toDataURL('image/png');
  }

  // ------------------------------------------------------------------ search
  // One search for the bar at the top and for the start and destination of directions: what is
  // on the device first (coordinates, saved places, house numbers and every name of the
  // downloaded maps, cities of the world, your maps, the countries and regions of the map list),
  // OpenStreetMap's online search when asked (a button or Enter; its rules forbid searching as
  // you type).
  const namesCache = new Map(); // region -> [[name, cls, lon, lat, id]]
  const mfPlaces = new Map(); // country map id -> its names (all of them once prepared, else its towns)
  /** The name lists of the downloaded maps: [[[name, cls, lon, lat, id]]] */
  async function nameLists() {
    const out = [];
    for (const m of OFF.list()) {
      if (m.state !== 'done') continue;
      if (!mfPlaces.has(m.id)) mfPlaces.set(m.id, (OFF.indexed(m) ? OFF.index(m) : OFF.places(m)).catch(() => []));
      out.push(await mfPlaces.get(m.id));
    }
    for (const r of regions) {
      if (!namesCache.has(r.id)) {
        try {
          const n = await BloodFlow.files.read(`regions/${r.id}/names.json`, 'json');
          namesCache.set(r.id, Object.values(n).flat());
        } catch { namesCache.set(r.id, []); }
      }
      out.push(namesCache.get(r.id));
    }
    return out;
  }
  function nearestName(loc) {
    let best = null, bd = 400;
    for (const list of namesCache.values()) for (const n of list) {
      const c = BM.CLASSES[n[1]].id;
      if (!/^(place|road|poi)/.test(c)) continue;
      const d = G.distance(loc.lat, loc.lon, n[3], n[2]);
      if (d < bd) { bd = d; best = n[0]; }
    }
    return best;
  }
  const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const normed = new WeakMap(); // name list -> its names in lower case without accents (made once)
  let nearNames = { key: '', list: [] }; // the names around the middle of the map, last read
  const normsOf = (list) => { let n = normed.get(list); if (!n) { n = list.map((e) => norm(e[0])); normed.set(list, n); } return n; };
  /** "Kungsgatan 12", "Main Street 12b", "12 Main Street" -> { street, number } */
  function splitAddress(q) {
    let m = /^(.*\D)[\s,]+(\d+\s?[a-z]?)$/i.exec(q);
    if (m && m[1].replace(/[\s,]+$/, '').length >= 3) return { street: m[1].replace(/[\s,]+$/, ''), number: m[2].replace(/\s/g, '') };
    m = /^(\d+\s?[a-z]?)[\s,]+(\D.*)$/i.exec(q);
    if (m && m[2].trim().length >= 3) return { street: m[2].trim(), number: m[1].replace(/\s/g, '') };
    return null;
  }
  const mid = (b) => ({ lon: (b[0] + b[2]) / 2, lat: (b[1] + b[3]) / 2 });

  /**
   * Places for a search, best first: [{ title, rows: [{ name, desc, lat, lon, zoom?, bbox?, kind }] }].
   * opts.route: for a start or destination (no whole maps or countries).
   */
  async function findPlaces(q, opts = {}) {
    q = q.trim();
    const nq = norm(q), groups = [];
    if (!nq) return groups;
    const here = location || map.getView();
    const far = (lat, lon) => G.distance(here.lat, here.lon, lat, lon);
    const away = (d) => `${G.fmtDistance(d, units())} away`;
    // coordinates: "59.3293, 18.0686" or "59.3293 18.0686"
    const cm = /^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(q);
    if (cm && Math.abs(+cm[1]) <= 90 && Math.abs(+cm[2]) <= 180) groups.push({ title: 'Coordinates', rows: [{ name: G.fmtCoord(+cm[1], +cm[2]), desc: 'Point', lat: +cm[1], lon: +cm[2], kind: 'point' }] });
    // saved places
    const saved = favorites.filter((f) => norm(f.name).includes(nq) || (f.note && norm(f.note).includes(nq)))
      .map((f) => ({ name: f.name, desc: `Saved place, ${away(far(f.lat, f.lon))}`, lat: f.lat, lon: f.lon, kind: 'saved' }))
      .slice(0, 6);
    if (saved.length) groups.push({ title: 'Saved places', rows: saved });
    // every name of the downloaded maps (and those near the middle of the map)
    const v0 = map.getView();
    const lists = await nameLists();
    if (OFF.has()) {
      // (read once for the place on the map, not again for every letter typed)
      const key = `${v0.lon.toFixed(3)},${v0.lat.toFixed(3)},${OFF.list().length}`;
      if (nearNames.key !== key) nearNames = { key, list: await OFF.namesNear(v0.lon, v0.lat, 4).catch(() => []) };
      lists.unshift(nearNames.list);
    }
    const rows = [], seen = new Set(), prefixOnly = nq.length < 2;
    for (const list of lists) {
      const nn = normsOf(list);
      for (let k = 0; k < list.length; k++) {
        const i = nn[k].indexOf(nq);
        if (i < 0 || (prefixOnly && i > 0)) continue;
        const n = list[k];
        const key = `${nn[k]}|${n[1]}|${Math.round(n[3] * 300)}|${Math.round(n[2] * 150)}`;
        if (seen.has(n[4]) || seen.has(key)) continue;
        seen.add(n[4]);
        seen.add(key);
        const cls = BM.CLASSES[n[1]].id;
        if (cls === 'address' && !/\D/.test(nq)) continue; // a bare number: not every house with it
        const d = far(n[3], n[2]);
        // the name's start and the whole name count, then towns and cities whose name starts so,
        // then the nearest (distance counts more for shops, buildings and streets than for towns)
        const town = cls === 'place-city' || cls === 'place-town' || cls === 'place-village' || cls === 'place-suburb';
        const score = (i === 0 ? 0 : 1) + (nn[k] === nq ? -0.5 : 0) + (town && i === 0 ? -1 : 0) + Math.log10(1 + d) / (town ? 3 : 2);
        rows.push({ name: n[0], kind: kindWord(cls), cls, desc: `${kindWord(cls)}, ${away(d)}`, lat: n[3], lon: n[2], score });
      }
    }
    rows.sort((a, b) => a.score - b.score);
    // the same street or place found in several pieces: keep the best piece
    const kept = [];
    for (const r of rows) {
      if (kept.some((k) => k.kind === r.kind && k.name === r.name && G.distance(k.lat, k.lon, r.lat, r.lon) < 1500)) continue;
      kept.push(r);
      if (kept.length >= 30) break;
    }
    // house numbers: the street by its name, then the number beside it
    const addr = splitAddress(q);
    if (addr && OFF.has()) {
      const ns = norm(addr.street), streets = [];
      for (const list of lists) {
        const nn = normsOf(list);
        for (let k = 0; k < list.length; k++) if (nn[k].includes(ns) && BM.CLASSES[list[k][1]].id.startsWith('road')) streets.push(list[k]);
      }
      streets.sort((a, b) => far(a[3], a[2]) - far(b[3], b[2]));
      const found = [], tried = [];
      for (const s of streets) {
        if (tried.some((t) => t[0] === s[0] && G.distance(t[3], t[2], s[3], s[2]) < 2000)) continue;
        tried.push(s);
        if (tried.length > 6) break;
        for (const a of await OFF.addresses(s[0], addr.number, s[2], s[3], 1.5).catch(() => [])) {
          if (found.some((f) => G.distance(f.lat, f.lon, a.lat, a.lon) < 40)) continue;
          found.push({ name: `${s[0]} ${a.number}`, desc: `Address, ${away(far(a.lat, a.lon))}`, lat: a.lat, lon: a.lon, zoom: 18, kind: 'address' });
        }
      }
      if (found.length) groups.push({ title: 'Addresses', rows: found.slice(0, 6) });
    }
    if (kept.length) groups.push({ title: 'On your offline maps', rows: kept.slice(0, 25) });
    // cities of the world (no download needed)
    const cities = world.places.filter((p) => norm(p[0]).includes(nq))
      .sort((a, b) => (norm(a[0]).startsWith(nq) ? 0 : 1) - (norm(b[0]).startsWith(nq) ? 0 : 1))
      .filter((p) => !kept.some((k) => k.name === p[0] && G.distance(k.lat, k.lon, p[2], p[1]) < 8000))
      .slice(0, 5)
      .map((p) => ({ name: p[0], desc: `City, ${away(far(p[2], p[1]))}`, lat: p[2], lon: p[1], zoom: 11, kind: 'city' }));
    if (cities.length) groups.push({ title: 'Cities', rows: cities });
    if (!opts.route) {
      // your maps, and the countries and regions there are maps of
      const mine = [];
      for (const m of OFF.list()) if (m.state === 'done' && norm(m.name).includes(nq)) mine.push({ name: m.name, desc: `Your map, ${G.fmtBytes(m.size || 0)}`, bbox: m.bbox, ...mid(m.bbox), kind: 'map' });
      for (const r of regions) if (norm(r.name).includes(nq)) mine.push({ name: r.name, desc: 'Your detailed area', bbox: r.bbox, ...mid(r.bbox), kind: 'map' });
      if (mine.length) groups.push({ title: 'Your maps', rows: mine.slice(0, 5) });
      const cat = OFF.catalog();
      if (cat && cat.maps && nq.length >= 2) {
        const areas = [];
        for (const [p, e] of Object.entries(cat.maps)) {
          const name = OFF.nameOf(p), nn = norm(name);
          if (!nn.includes(nq) || !e.bbox) continue;
          const have = OFF.list().some((m) => m.path === p && m.state === 'done');
          areas.push({ name, desc: `${OFF.folderOf(p) || 'Map'}, ${have ? 'downloaded' : `map ${G.fmtBytes(e.size)}`}`, bbox: e.bbox, ...mid(e.bbox), kind: 'area', pre: nn.startsWith(nq) ? 1 : 0 });
        }
        areas.sort((a, b) => b.pre - a.pre || a.name.localeCompare(b.name));
        if (areas.length) groups.push({ title: 'Countries and regions', rows: areas.slice(0, 5) });
      }
    }
    return groups;
  }
  /** OpenStreetMap's search (Nominatim), when the user asks for it. */
  async function findOnline(q) {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&q=${encodeURIComponent(q)}&viewbox=${map.viewBBox().join(',')}&accept-language=${encodeURIComponent(navigator.language || 'en')}`;
    const r = await BloodFlow.net.fetch(url, { headers: { Accept: 'application/json' } });
    const list = r.status === 200 ? r.json() : [];
    return list.map((x) => ({ name: x.name || x.display_name.split(',')[0], desc: x.display_name, lat: +x.lat, lon: +x.lon, bbox: x.boundingbox && [+x.boundingbox[2], +x.boundingbox[0], +x.boundingbox[3], +x.boundingbox[1]], kind: 'online' }));
  }
  /** Maps whose search is still being prepared: a line saying so (and the preparing starts). */
  function searchNote() {
    const wait = OFF.list().filter((m) => m.state === 'done' && !OFF.indexed(m));
    if (!wait.length) return null;
    if (!indexing) indexMaps();
    const what = wait.map((m) => (indexProgress.has(m.id) ? `${m.name} (${Math.round(indexProgress.get(m.id) * 100)} %)` : m.name)).join(', ');
    return h('div', { class: 'empty small' }, `Search is being prepared for ${what}. Until it is ready, the streets and places near the middle of the map and the towns are found.`);
  }
  function kindWord(cls) {
    if (cls.startsWith('road')) return 'Street';
    if (cls.startsWith('path')) return 'Path';
    if (cls === 'place-city') return 'City';
    if (cls === 'place-town') return 'Town';
    if (cls === 'place-village') return 'Village';
    if (cls.startsWith('place')) return 'Place';
    return { 'poi-food': 'Food and drink', 'poi-shop': 'Shop', 'poi-transport': 'Transport', 'poi-health': 'Health', 'poi-tourism': 'Sight', 'poi-education': 'Education',
      water: 'Water', park: 'Park', 'land-forest': 'Forest', building: 'Building', rail: 'Railway', 'waterway-river': 'River', 'waterway-stream': 'Stream', address: 'Address' }[cls]
      || cls.replace(/^(poi|land|line|point|amenity)-/, '').replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
  }
  const svgIcon = (inner) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = inner; return s; };
  const ROUTE_ICON = '<path d="M6 20V10a4 4 0 0 1 4-4h9m0 0-3.5-3.5M19 6l-3.5 3.5"/><circle cx="6" cy="20" r="1.2"/>';
  /** One result: the place (pick), and a directions button when route is given. */
  function resultRow(r, pick, route, num) {
    const lit = (on) => { if (num && searchPins && searchPins.rows[num - 1] === r) highlightPin(on ? num - 1 : searchPins.chosen); };
    return h('div', { class: 'r', onpointerenter: () => lit(true), onpointerleave: () => lit(false) },
      h('button', { class: num ? 'pick has-num' : 'pick', onclick: () => pick(r), onfocus: () => lit(true), onblur: () => lit(false) },
        num ? h('span', { class: 'num', 'aria-label': `Pin ${num}` }, String(num)) : null, h('span', { class: 'n' }, r.name), h('span', { class: 'd' }, r.desc || '')),
      route && r.kind !== 'area' && r.kind !== 'map' ? h('button', { class: 'go', title: 'Directions', 'aria-label': `Directions to ${r.name}`, onclick: () => route(r) }, svgIcon(ROUTE_ICON)) : null);
  }
  /**
   * Wires a search field to a result box. pick(row) when a place is chosen; route(row) adds a
   * directions button to each; opts.route keeps whole maps out; empty() when the field is cleared.
   */
  function searchField(input, box, { pick, route, forRoute, empty, choose }) {
    let t = null, seq = 0;
    async function run(online) {
      const q = input.value.trim(), my = ++seq;
      if (!q) { clearPins(input); if (empty) empty(); else box.hidden = true; return; }
      const groups = await findPlaces(q, { route: forRoute });
      if (my !== seq) return;
      const canOnline = settings.onlineSearch !== false;
      // every result with a place gets a numbered pin on the map (whole maps and countries do not)
      const rows = [];
      const numOf = (r) => (Number.isFinite(r.lat) && Number.isFinite(r.lon) && r.kind !== 'map' && r.kind !== 'area' ? rows.push(r) : 0);
      const head = h('div', { class: 'res-head' });
      const drawHead = () => head.replaceChildren(...(rows.length ? [h('span', {}, rows.length === 1 ? '1 place on the map' : `${rows.length} places on the map`),
        h('button', { class: 'show-all', onclick: () => showPinsOnMap(box) }, svgIcon(PIN_ICON), 'Show on the map')] : []));
      const parts = [head];
      for (const g of groups) parts.push(h('h4', {}, g.title), g.rows.map((r) => resultRow(r, pick, route, numOf(r))));
      let onlineBox = null;
      if (canOnline && online) { onlineBox = h('div', { class: 'empty' }, 'Searching OpenStreetMap…'); parts.push(h('h4', {}, 'Online results'), onlineBox); }
      if (!groups.length && !online) parts.push(h('div', { class: 'empty' }, 'Nothing found on your maps.'));
      const note = searchNote();
      if (note) parts.push(note);
      if (canOnline && !online) parts.push(h('button', { class: 'more', onclick: () => { clearTimeout(t); run(true); } }, svgIcon('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>'), `Search online for “${q}”`));
      box.replaceChildren(...parts.flat(Infinity));
      box.hidden = false;
      drawHead();
      setPins(rows, input, choose || ((i) => { pick(rows[i]); clearPins(input); }), q);
      if (!onlineBox) return;
      try {
        const list = await findOnline(q);
        if (my !== seq || !onlineBox.isConnected) return;
        onlineBox.replaceWith(...(list.length ? list.map((r) => resultRow(r, pick, route, numOf(r))) : [h('div', { class: 'empty' }, 'No online results.')]));
        drawHead();
        setPins(rows, input, choose || ((i) => { pick(rows[i]); clearPins(input); }), q);
      } catch {
        if (my === seq) onlineBox.textContent = 'Online search is not available right now (no internet?).';
      }
    }
    input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => run(false), 180); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(t); run(true); } });
    return { run };
  }

  // the bar at the top
  const topSearch = searchField($('q'), $('results'), { pick: showResult, route: routeTo, choose: (i) => chooseResult(i) });
  $('q').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('results').hidden = true; });
  $('q').addEventListener('focus', () => { if ($('q').value.trim()) { if ($('results').childElementCount) $('results').hidden = false; else topSearch.run(false); } });
  $('q-go').addEventListener('click', () => { if ($('q').value.trim()) topSearch.run(false); else $('q').focus(); });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.search')) $('results').hidden = true; });
  function showResult(r) {
    $('results').hidden = true;
    $('q').blur();
    banner(null);
    if (r.bbox && G.bboxAreaKm2(r.bbox) > 0.05) map.fitBounds(r.bbox, 60); else map.setView(r.lon, r.lat, r.zoom || 17);
    setFollow(false);
    if (r.kind === 'area' || r.kind === 'map') return; // a whole country or map: only show it
    const i = searchPins && searchPins.owner === $('q') ? searchPins.rows.indexOf(r) : -1;
    showPlace({ name: r.name, desc: r.desc, lat: r.lat, lon: r.lon }, i >= 0 ? i : undefined);
  }

  // ------------------------------------------------------------------ search results on the map
  // Every result of a search is a numbered pin (the same number as in the list), so the right
  // one is easy to find; a tapped pin opens that place, and ‹ › step through the others.
  const PIN_ICON = '<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>';
  let searchPins = null; // { rows, owner (the search field), choose(i), q, chosen }
  function setPins(rows, owner, choose, q) {
    if (!rows.length) { clearPins(owner); return; }
    const keep = searchPins && searchPins.owner === owner && searchPins.q === q ? searchPins.chosen : -1;
    searchPins = { rows, owner, choose, q, chosen: keep };
    map.setOverlay('results', { items: rows.map((r) => ({ lon: r.lon, lat: r.lat })), active: keep });
  }
  function clearPins(owner) {
    if (!searchPins || (owner && searchPins.owner !== owner)) return;
    searchPins = null;
    map.setOverlay('results', null);
    if ($('banner').classList.contains('pins')) banner(null);
  }
  function highlightPin(i) {
    const o = map.overlays.results;
    if (!o || o.active === i) return;
    o.active = i == null ? -1 : i;
    map.redraw();
  }
  /** Moves the map so that every result pin can be seen. */
  function fitPins() {
    if (!searchPins) return;
    let w = 180, s = 90, e = -180, n = -90;
    for (const r of searchPins.rows) { w = Math.min(w, r.lon); e = Math.max(e, r.lon); s = Math.min(s, r.lat); n = Math.max(n, r.lat); }
    if (G.distance(s, w, n, e) < 150) map.setView((w + e) / 2, (s + n) / 2, Math.max(map.getView().z, 16));
    else {
      const padX = (e - w) * 0.08, padY = (n - s) * 0.12; // room for the pins' heads
      map.fitBounds([w - padX, s - padY * 0.4, e + padX, n + padY], 56);
    }
    setFollow(false);
  }
  /** Hides the list and shows all results as pins, with a note how to choose one. */
  function showPinsOnMap(box) {
    if (!searchPins) return;
    const owner = searchPins.owner;
    if (owner === $('q')) { box.hidden = true; owner.blur(); if (panel === 'info') closePanel(); }
    fitPins();
    banner([h('div', { class: 'txt' }, h('b', {}, 'Tap a numbered pin to choose it'), h('span', {}, `${searchPins.rows.length} results for “${searchPins.q}”`)),
      owner === $('q') ? h('button', { class: 'bf-btn btn-s', onclick: () => { banner(null); box.hidden = false; } }, 'List') : null,
      h('button', { class: 'bf-btn btn-s quiet', 'aria-label': 'Hide the result pins', onclick: () => clearPins() }, '×')], 'pins');
  }
  /** A result chosen on the map (or with ‹ ›): its place card; the other pins stay. */
  function chooseResult(i, step) {
    const p = searchPins;
    if (!p || !p.rows[i]) return;
    const r = p.rows[i];
    p.chosen = i;
    highlightPin(i);
    banner(null);
    $('results').hidden = true;
    if (step) {
      const [sx, sy] = map.screenOf(r.lon, r.lat);
      if (sx < 40 || sy < 90 || sx > map.w - 40 || sy > map.h - 40) map.setView(r.lon, r.lat);
      setFollow(false);
    }
    showPlace({ name: r.name, desc: r.desc, lat: r.lat, lon: r.lon }, i);
  }
  /** Directions to a place: from your location (or the start chosen before), found at once when possible. */
  function routeTo(r) {
    $('results').hidden = true;
    $('q').blur();
    clearPins();
    directions.to = { type: 'point', lat: r.lat, lon: r.lon, name: r.name };
    if (!directions.from) directions.from = { type: 'me' };
    directions.result = null;
    openPanel('directions');
    autoRoute();
  }
  /** Find the route when the start and destination are known; with "My location" not known yet, when it comes. */
  function autoRoute() {
    if (!directions.to) return;
    if (endpointPos(directions.from)) { directions.waiting = false; findRoute(); return; }
    if (directions.from && directions.from.type === 'me') { directions.waiting = true; startLocation(); drawDirections(); }
  }

  // ------------------------------------------------------------------ taps, info and favourites
  function onTap(e) {
    $('results').hidden = true;
    if (e.result != null && searchPins && !pickTarget) { searchPins.choose(e.result); return; }
    if (pickTarget) {
      directions[pickTarget] = { type: 'point', lat: e.lat, lon: e.lon, name: e.hit && e.hit.feature.name ? e.hit.feature.name : 'Point on map' };
      directions.result = null;
      pickTarget = null;
      banner(null);
      openPanel('directions');
      autoRoute();
      return;
    }
    if (panel === 'download') return;
    if (e.hit) showFeature(e.hit);
    else if (panel === 'info') closePanel();
  }
  function onLongPress(e) {
    showPlace({ name: 'Dropped pin', desc: G.fmtCoord(e.lat, e.lon), lat: e.lat, lon: e.lon, pin: true });
  }

  function placeActions(p) {
    const fav = favorites.find((f) => G.distance(f.lat, f.lon, p.lat, p.lon) < 3);
    return h('div', { class: 'row' },
      h('button', { class: 'bf-btn primary', onclick: () => routeTo(p) }, 'Directions'),
      fav ? h('button', { class: 'bf-btn', onclick: () => { favorites = favorites.filter((f) => f !== fav); saveFavorites(); BloodFlow.toast('Removed from saved places'); showPlace(p); } }, '★ Saved')
        : h('button', { class: 'bf-btn', onclick: () => addFavorite(p) }, '☆ Save'),
      p.pin ? h('button', { class: 'bf-btn quiet', onclick: () => { manualLocation = true; if (stopWatch) { stopWatch(); stopWatch = null; } onLocation({ lat: p.lat, lon: p.lon, accuracy: null }); BloodFlow.toast('Location set by hand'); } }, "I'm here") : null);
  }

  function showPlace(p, result) {
    const sp = result != null && searchPins && searchPins.rows[result] ? searchPins : null;
    openPanel('info', sp ? `Result ${result + 1} of ${sp.rows.length}` : 'Place');
    if (sp) { sp.chosen = result; highlightPin(result); map.setOverlay('pin', null); } else map.setOverlay('pin', { lat: p.lat, lon: p.lon });
    const dist = location ? `${G.fmtDistance(G.distance(location.lat, location.lon, p.lat, p.lon), units())} from you` : '';
    const nav = sp && sp.rows.length > 1 ? h('div', { class: 'res-nav' },
      h('button', { class: 'bf-btn btn-s', 'aria-label': 'Previous result', disabled: result <= 0 || null, onclick: () => chooseResult(result - 1, true) }, '‹'),
      h('span', { class: 'num' }, String(result + 1)),
      h('button', { class: 'bf-btn btn-s', 'aria-label': 'Next result', disabled: result >= sp.rows.length - 1 || null, onclick: () => chooseResult(result + 1, true) }, '›'),
      h('button', { class: 'bf-btn btn-s quiet', onclick: () => showPinsOnMap($('results')) }, `All ${sp.rows.length} on the map`)) : null;
    body(nav, h('div', { class: 'info-title' }, p.name), p.desc ? h('p', { class: 'muted' }, p.desc) : null, dist ? h('p', { class: 'small muted' }, dist) : null,
      placeActions(p), h('p', { class: 'small muted' }, G.fmtCoord(p.lat, p.lon)));
  }

  function showFeature(hit) {
    const f = hit.feature, t = f.tags;
    const name = f.name || BM.describe(t).replace(/^./, (c) => c.toUpperCase());
    const what = BM.describe(t);
    const addr = [t['addr:street'] && `${t['addr:street']} ${t['addr:housenumber'] || ''}`.trim(), t['addr:postcode'] && `${t['addr:postcode']} ${t['addr:city'] || ''}`.trim()].filter(Boolean).join(', ');
    const p = { name, lat: hit.lat, lon: hit.lon, desc: what };
    map.setOverlay('pin', { lat: hit.lat, lon: hit.lon });
    openPanel('info', 'Place');
    const links = [];
    if (t.website || t['contact:website']) links.push(h('button', { class: 'bf-btn btn-s', onclick: () => BloodFlow.openUrl(t.website || t['contact:website']) }, 'Website'));
    if (t.phone || t['contact:phone']) links.push(h('button', { class: 'bf-btn btn-s', onclick: () => BloodFlow.openUrl('tel:' + (t.phone || t['contact:phone']).replace(/\s/g, '')) }, `Call ${t.phone || t['contact:phone']}`));
    const osmType = { n: 'node', w: 'way', r: 'relation' }[f.id[0]];
    if (osmType) links.push(h('button', { class: 'bf-btn btn-s quiet', onclick: () => BloodFlow.openUrl(`https://www.openstreetmap.org/${osmType}/${f.id.slice(1)}`) }, 'Open on openstreetmap.org'));
    else links.push(h('button', { class: 'bf-btn btn-s quiet', onclick: () => BloodFlow.openUrl(`https://www.openstreetmap.org/#map=18/${hit.lat.toFixed(5)}/${hit.lon.toFixed(5)}`) }, 'See on openstreetmap.org'));
    const dist = location ? `${G.fmtDistance(G.distance(location.lat, location.lon, hit.lat, hit.lon), units())} from you` : '';
    body(
      h('div', { class: 'info-title' }, name),
      h('p', { class: 'muted' }, [what !== name.toLowerCase() ? what.replace(/^./, (c) => c.toUpperCase()) : null, addr].filter(Boolean).join(', ')),
      t.opening_hours ? h('p', { class: 'small' }, `Opening hours: ${t.opening_hours}`) : null,
      dist ? h('p', { class: 'small muted' }, dist) : null,
      placeActions(p),
      links.length ? h('div', { class: 'row' }, links) : null,
      h('details', {}, h('summary', {}, `All OpenStreetMap data (${Object.keys(t).length})`),
        h('table', { class: 'tags' }, Object.entries(t).sort().map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', {}, v))))),
      h('p', { class: 'small muted' }, osmType ? `${G.fmtCoord(hit.lat, hit.lon)}, OSM ${osmType} ${f.id.slice(1)}` : G.fmtCoord(hit.lat, hit.lon)));
  }

  function addFavorite(p) {
    const name = prompt('Name for this place', p.name && p.name !== 'Dropped pin' ? p.name : '');
    if (name === null) return;
    favorites.push({ id: newId(), name: name.trim() || 'Saved place', lat: p.lat, lon: p.lon, note: p.desc || '', created: Date.now() });
    saveFavorites();
    BloodFlow.toast('Saved');
    if (panel === 'info') showPlace({ ...p, name: name.trim() || p.name });
  }

  function drawSaved() {
    const here = location;
    const list = favorites.slice().sort((a, b) => (here ? G.distance(here.lat, here.lon, a.lat, a.lon) - G.distance(here.lat, here.lon, b.lat, b.lon) : a.name.localeCompare(b.name)));
    body(
      h('p', { class: 'muted small' }, 'Long-press the map, or open any place, to save it.'),
      location ? h('button', { class: 'bf-btn', onclick: () => addFavorite({ name: nearestName(location) || 'My location', lat: location.lat, lon: location.lon }) }, 'Save my location') : null,
      list.length ? h('ul', { class: 'list' }, list.map((f) => h('li', { class: 'item' },
        h('span', { class: 'ic' }, '★'),
        h('span', { class: 't' }, f.name),
        h('span', { class: 'small muted' }, here ? G.fmtDistance(G.distance(here.lat, here.lon, f.lat, f.lon), units()) : ''),
        f.note ? h('span', { class: 's' }, f.note) : null,
        h('div', { class: 'acts' },
          h('button', { class: 'bf-btn btn-s', onclick: () => { map.setView(f.lon, f.lat, Math.max(map.getView().z, 16)); setFollow(false); if (window.innerWidth < 720) closePanel(); } }, 'Show'),
          h('button', { class: 'bf-btn btn-s primary', onclick: () => { directions.to = { type: 'fav', id: f.id, lat: f.lat, lon: f.lon, name: f.name }; if (!directions.from) directions.from = { type: 'me' }; directions.result = null; openPanel('directions'); autoRoute(); } }, 'Directions'),
          h('button', { class: 'bf-btn btn-s quiet', onclick: () => { const n = prompt('Name', f.name); if (n && n.trim()) { f.name = n.trim(); saveFavorites(); drawSaved(); } } }, 'Rename'),
          h('button', { class: 'bf-btn btn-s quiet danger', onclick: () => { if (confirm(`Remove "${f.name}"?`)) { favorites = favorites.filter((x) => x !== f); saveFavorites(); drawSaved(); } } }, 'Remove'))))) : h('p', { class: 'muted' }, 'No saved places yet.'));
  }

  // ------------------------------------------------------------------ directions
  const graphCache = new Map(); // mode -> graph
  const endpointPos = (e) => (!e ? null : e.type === 'me' ? (location ? { lat: location.lat, lon: location.lon, name: 'your location' } : null) : { lat: e.lat, lon: e.lon, name: e.name });
  const endpointLabel = (e) => (!e ? 'Choose a destination' : e.type === 'me' ? 'My location' : e.name || 'Point on map');

  function drawDirections(openChooser) {
    // where to start or go: search every place of your maps (and online), your location, a
    // point on the map, or a saved place
    const chooser = (which) => {
      const label = which === 'from' ? 'Search for the start' : 'Search for the destination';
      const input = h('input', { class: 'bf-input', type: 'search', placeholder: label, autocomplete: 'off', 'aria-label': label, id: 'dir-q' });
      const box = h('div', { class: 'results inline', hidden: true });
      const set = (e) => { directions[which] = e; directions.result = null; drawDirections(); autoRoute(); };
      searchField(input, box, { forRoute: true, pick: (r) => set({ type: 'point', lat: r.lat, lon: r.lon, name: r.name }) });
      setTimeout(() => input.focus(), 0);
      return h('div', { class: 'choices' }, input, box,
        h('button', { onclick: () => { if (!location) startLocation(); set({ type: 'me' }); } }, '◎ My location'),
        h('button', { onclick: () => { pickTarget = which; closePanel(); banner([h('div', { class: 'txt' }, h('b', {}, `Tap the map to choose the ${which === 'from' ? 'start' : 'destination'}`)), h('button', { class: 'bf-btn btn-s', onclick: () => { pickTarget = null; banner(null); openPanel('directions'); } }, 'Cancel')]); } }, '⌖ Choose on the map'),
        favorites.map((f) => h('button', { onclick: () => set({ type: 'fav', id: f.id, lat: f.lat, lon: f.lon, name: f.name }) }, `★ ${f.name}`)));
    };
    const r = directions.result;
    body(
      h('div', { class: 'endpoints' },
        h('button', { class: 'endpoint', onclick: () => drawDirections('from') }, h('i', { style: 'background:#22a861' }), h('span', {}, endpointLabel(directions.from))),
        h('button', { class: 'swap', 'aria-label': 'Swap start and destination', onclick: () => { [directions.from, directions.to] = [directions.to, directions.from]; directions.result = null; drawDirections(); } }, '⇅'),
        h('button', { class: 'endpoint', onclick: () => drawDirections('to') }, h('i', { style: 'background:#e0302a' }), h('span', {}, endpointLabel(directions.to)))),
      openChooser ? chooser(openChooser) : null,
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Travel mode' }, BM.MODES.map((m) => h('button', { 'aria-pressed': String(directions.mode === m.id), onclick: () => { directions.mode = m.id; directions.result = null; drawDirections(); if (directions.to) findRoute(); } }, h('span', { class: 'e' }, m.icon), m.label))),
      directions.waiting && !location ? h('p', { class: 'muted small' }, 'Finding your location; the route follows.') : null,
      h('button', { class: 'bf-btn primary', disabled: !directions.to || null, onclick: findRoute }, 'Find route'),
      r ? [
        h('div', { class: 'summary' }, h('b', {}, G.fmtDuration(r.seconds)), h('span', { class: 'muted' }, G.fmtDistance(r.metres, units()))),
        h('div', { class: 'row' },
          h('button', { class: 'bf-btn primary', onclick: () => startNav() }, directions.nav ? 'Navigating' : 'Start'),
          h('button', { class: 'bf-btn', onclick: () => clearRoute() }, 'Clear route')),
        h('ol', { class: 'steps' }, r.steps.map((s, i) => h('li', { class: directions.nav && i === directions.step ? 'cur' : '' }, h('button', { onclick: () => { map.setView(s.at[0], s.at[1], Math.max(map.getView().z, 17)); setFollow(false); } }, h('span', {}, s.text), h('span', { class: 'm' }, s.metres ? G.fmtDistance(s.metres, units()) : ''))))),
      ] : h('p', { class: 'muted small' }, 'Directions work offline on the roads and paths of your downloaded maps.'));
  }

  async function findRoute() {
    const from = endpointPos(directions.from), to = endpointPos(directions.to);
    if (!to) return BloodFlow.toast('Choose a destination', { kind: 'error' });
    if (!from) { await startLocation(); return BloodFlow.toast('Waiting for your location; try again in a moment, or choose a start on the map', { kind: 'error' }); }
    banner(h('div', { class: 'txt' }, h('b', {}, 'Finding a route…')));
    await new Promise((r) => setTimeout(r, 30));
    try {
      const graph = await graphFor(directions.mode, [from, to]);
      const r = BM.route(graph, from, to);
      directions.result = r;
      directions.step = 0;
      map.setOverlay('route', { coords: r.coords, mode: r.mode, color: '#2f7ed8' });
      const lons = r.coords.map((c) => c[0]), lats = r.coords.map((c) => c[1]);
      if (!directions.nav) map.fitBounds([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], 80);
      banner(null);
    } catch (e) {
      banner(null);
      directions.result = null;
      map.setOverlay('route', null);
      BloodFlow.toast(e.message, { kind: 'error' });
    }
    if (panel === 'directions') drawDirections();
  }

  async function graphFor(mode, pts) {
    // every downloaded tile of the areas containing the start and end
    const regs = regions.filter((r) => pts.some((p) => G.bboxContains(r.bbox, p.lon, p.lat)));
    if (!regs.length) {
      // country maps: the roads around both points and the main roads between them
      const key = mode + ':mf:' + pts.map((p) => p.lat.toFixed(4) + ',' + p.lon.toFixed(4)).join(';');
      if (graphCache.has(key)) return graphCache.get(key);
      const tiles = await OFF.routeTiles(pts, mode, (f) => banner(h('div', { class: 'txt' }, h('b', {}, 'Finding a route…'), h('span', {}, `Reading the roads ${Math.round(f * 100)} %`))));
      if (!tiles) throw new Error('Directions need a downloaded map covering the start and destination.');
      const g = BM.buildGraph(tiles, mode);
      graphCache.clear();
      graphCache.set(key, g);
      return g;
    }
    const key = mode + ':' + regs.map((r) => r.id + ':' + r.updated).join(',');
    if (graphCache.has(key)) return graphCache.get(key);
    const tiles = [];
    for (const r of regs) {
      for (const t of Object.values(r.tiles)) {
        if (!t.done) continue;
        const raw = await BloodFlow.files.read(`tiles/${r.id}/${t.key}.json`, 'json');
        tiles.push(BM.decodeTile(raw));
      }
    }
    const g = BM.buildGraph(tiles, mode);
    graphCache.clear();
    graphCache.set(key, g);
    return g;
  }

  function clearRoute() {
    directions.result = null;
    directions.nav = false;
    map.setOverlay('route', null);
    banner(null);
    drawDirections();
  }

  async function startNav() {
    if (!directions.result) return;
    directions.nav = true;
    if (!location) await startLocation();
    setFollow(true);
    if (location) map.setView(location.lon, location.lat, 17.5);
    if (window.innerWidth < 720) closePanel();
    navTick();
  }

  let rerouting = false;
  function navTick() {
    const r = directions.result;
    if (!directions.nav || !r || !location) return;
    // next step: first one we have not reached yet
    while (directions.step < r.steps.length - 1 && G.distance(location.lat, location.lon, r.steps[directions.step].at[1], r.steps[directions.step].at[0]) < 25) directions.step++;
    const next = r.steps[directions.step];
    const toNext = G.distance(location.lat, location.lon, next.at[1], next.at[0]);
    const dest = r.coords[r.coords.length - 1];
    const toEnd = G.distance(location.lat, location.lon, dest[1], dest[0]);
    if (toEnd < 25) {
      banner([h('div', { class: 'txt' }, h('b', {}, 'You have arrived')), h('button', { class: 'bf-btn btn-s', onclick: () => clearRoute() }, 'Done')], 'nav');
      directions.nav = false;
      return;
    }
    // off the route? find a new one (not too often)
    let off = Infinity;
    for (const c of r.coords) off = Math.min(off, G.distance(location.lat, location.lon, c[1], c[0]));
    if (off > 60 && !rerouting && directions.from.type === 'me') {
      rerouting = true;
      findRoute().finally(() => { setTimeout(() => { rerouting = false; }, 15000); });
    }
    banner([h('div', { class: 'txt' }, h('b', {}, next.text), h('span', {}, `In ${G.fmtDistance(toNext, units())}, ${G.fmtDistance(toEnd, units())} to go`)),
      h('button', { class: 'bf-btn btn-s', onclick: () => { directions.nav = false; banner(null); } }, 'Stop')], 'nav');
  }

  // ------------------------------------------------------------------ settings, resume and update checks
  BloodFlow.settings.onChange((s) => { settings = s; map.opts.labels = s.labels !== false; map.redraw(); drawScale(); });

  const unfinished = regions.find((r) => !Object.values(r.tiles).every((t) => t.done) && !r.error);
  if (unfinished) {
    banner([h('div', { class: 'txt' }, h('b', {}, `${unfinished.name} is not fully downloaded`), h('span', {}, 'Continue where it stopped?')),
      h('button', { class: 'bf-btn btn-s primary', onclick: () => { banner(null); startDownload(unfinished); } }, 'Continue'),
      h('button', { class: 'bf-btn btn-s quiet', onclick: () => banner(null) }, 'Later')]);
  } else {
    const every = { weekly: 7, monthly: 30 }[settings.updateCheck || 'weekly'];
    const last = await S.get('lastUpdateCheck', 0);
    if (every && regions.length && Date.now() - last > every * 86400000) setTimeout(() => checkUpdates(false), 4000);
  }
  if (!regions.length && !OFF.list().length && !view0.visited) {
    S.set('view', { ...view0, visited: true });
    openPanel('getmaps');
  }
  suggestMap();
  nameLists(); // warm the search index
})();
