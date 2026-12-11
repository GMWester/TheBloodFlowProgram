// BleedingMaps widget: the map around you, live. GPL-2.0-only.
(async function () {
  'use strict';
  await BloodFlow.ready();
  const BM = window.BM, G = BM.geo;
  const $ = (id) => document.getElementById(id);
  let settings = await BloodFlow.settings.all();
  const regions = await BloodFlow.storage.get('regions', []);
  const world = await fetch('data/world.json').then((r) => r.json());
  const index = () => regions.flatMap((r) => Object.values(r.tiles).filter((t) => t.done).map((t) => ({ key: t.key, region: r.id, bbox: t.bbox })));
  const map = new BM.MapView($('map'), {
    world, index, interactive: false, labels: true,
    scheme: () => (BloodFlow.theme.current() && BloodFlow.theme.current().scheme) || 'dark',
    load: (e) => BloodFlow.files.read(`tiles/${e.region}/${e.key}.json`, 'json'),
    blocks: (b, z) => BM.offline.blocksFor(b, z), loadBlock: (e) => BM.offline.load(e),
  });
  await BM.offline.init(map.world).catch(() => {});
  map.invalidate();
  BloodFlow.theme.onChange(() => map.redraw());
  BloodFlow.settings.onChange((s) => { settings = s; });
  const v = await BloodFlow.storage.get('view', { lon: 15, lat: 35, z: 2 });
  map.setView(v.lon, v.lat, Math.min(v.z, 14));
  $('w').addEventListener('click', () => BloodFlow.openModule());

  let lastPush = 0;
  const covered = (loc) => regions.some((r) => G.bboxContains(r.bbox, loc.lon, loc.lat)) || BM.offline.list().some((m) => m.state === 'done' && G.bboxContains(m.bbox, loc.lon, loc.lat));
  try {
    await BloodFlow.location.watch((pos, err) => {
      if (err) { $('where').textContent = 'Location unavailable'; return; }
      map.overlays.location = { lat: pos.lat, lon: pos.lon, accuracy: pos.accuracy, heading: pos.heading };
      map.setView(pos.lon, pos.lat, Number(settings.widgetZoom) || 16);
      $('where').textContent = covered(pos) ? 'You are here' : 'No offline map here yet';
      $('acc').textContent = pos.accuracy ? `±${G.fmtDistance(pos.accuracy, settings.units)}` : '';
      // Android home-screen widget gets a picture now and then
      if (Date.now() - lastPush > 120000) {
        lastPush = Date.now();
        setTimeout(() => {
          try {
            map.draw(true);
            BloodFlow.widgets.update('around-me', { title: 'Around you', subtitle: G.fmtCoord(pos.lat, pos.lon), image: $('map').toDataURL('image/png') });
          } catch { /* ignore */ }
        }, 1500);
      }
    }, { highAccuracy: settings.highAccuracy !== false });
  } catch (e) {
    $('msg').hidden = false;
    $('msg').textContent = `${e.message || e}`;
  }
})();
