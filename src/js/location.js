// Location for modules (SDK: BloodFlow.location). Android/iOS use the native GPS
// plugin; desktop uses the web view's geolocation (Windows Location, macOS Core
// Location, Linux GeoClue). Watches belong to a frame and stop when it closes.
const T = window.__TAURI__;
const nativeGeo = T && T.geolocation; // only present on Android and iOS

function normalize(p) {
  const c = p.coords || p;
  return {
    lat: c.latitude, lon: c.longitude, accuracy: c.accuracy ?? null,
    altitude: c.altitude ?? null, altitudeAccuracy: c.altitudeAccuracy ?? null,
    heading: Number.isFinite(c.heading) ? c.heading : null, speed: Number.isFinite(c.speed) ? c.speed : null,
    timestamp: p.timestamp || Date.now(),
  };
}

function webError(e) {
  if (!e) return 'Location is not available';
  if (e.code === 1) return 'Location permission was denied. Allow location for BloodFlow in your system settings.';
  if (e.code === 2) return 'Location is unavailable. Turn on location services (GPS) and try again.';
  if (e.code === 3) return 'Finding your location took too long. Try again outdoors or near a window.';
  return e.message || String(e);
}

function opts(o = {}) {
  return { enableHighAccuracy: o.highAccuracy !== false, timeout: o.timeout || 20000, maximumAge: o.maximumAge ?? 5000 };
}

async function permission() {
  if (!nativeGeo) return;
  let st = await nativeGeo.checkPermissions();
  if (st.location !== 'granted') st = await nativeGeo.requestPermissions(['location']);
  if (st.location !== 'granted') throw new Error('Location permission was denied. Allow location for BloodFlow in Android/iOS settings.');
}

export function available() {
  return !!nativeGeo || !!navigator.geolocation;
}

export async function getPosition(o) {
  if (nativeGeo) {
    await permission();
    return normalize(await nativeGeo.getCurrentPosition(opts(o)));
  }
  if (!navigator.geolocation) throw new Error('Location is not available on this device');
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition((p) => resolve(normalize(p)), (e) => reject(new Error(webError(e))), opts(o)));
}

/** cb(position | null, errorMessage?) ; resolves to a stop() function. */
export async function watchPosition(o, cb) {
  if (nativeGeo) {
    await permission();
    const id = await nativeGeo.watchPosition(opts(o), (p, err) => (err ? cb(null, String(err)) : cb(normalize(p))));
    return () => nativeGeo.clearWatch(id).catch(() => {});
  }
  if (!navigator.geolocation) throw new Error('Location is not available on this device');
  const id = navigator.geolocation.watchPosition((p) => cb(normalize(p)), (e) => cb(null, webError(e)), opts(o));
  return () => navigator.geolocation.clearWatch(id);
}
