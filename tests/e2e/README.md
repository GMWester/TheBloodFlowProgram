# End-to-end test (Linux desktop)

Drives the real app (WebKitGTK) through [tauri-driver](https://v2.tauri.app/develop/tests/webdriver/) and checks 24 behaviours (plus 15 more for BleedingMaps in maps-e2e.mjs):
- install from the module library, desktop shortcuts, module storage, unloading a closed module
- widget board, module settings, desktop widget windows, OLED theme, compact navigation
- single-instance `--module` launch, uninstall

**Run it in a throwaway container or VM.** It uses your real BloodFlow data folder and creates desktop shortcuts. Start with an empty data folder (`~/.local/share/com.gmwester.bloodflow`).

```bash
sudo apt-get install -y libwebkit2gtk-4.1-dev webkit2gtk-driver xvfb dbus-x11 imagemagick
cargo install tauri-driver --locked
npm ci && npm i --no-save webdriverio@9
bash tests/e2e/run-linux.sh
```

To test a module that is not published yet, set the library address before running:
1. In `settings.json`, set `"modules": { "registryUrl": "/path/to/registry.json" }`.
2. Put each module in a folder named after its id, next to that `registry.json`.

## BleedingMaps test (offline, no OpenStreetMap servers needed)

`maps-e2e.mjs` downloads, searches, routes and updates against a **mock Overpass server** fed with a real OSM extract:

```bash
python3 -m venv /tmp/osm && /tmp/osm/bin/pip install osmium
# any small .osm.pbf works; the pyrosm wheel ships Helsinki.osm.pbf
/tmp/osm/bin/python tests/e2e/mock-overpass/convert.py helsinki.osm.pbf /tmp/helsinki.json
python3 tests/e2e/mock-overpass/server.py /tmp/helsinki.json 8899 &
```

Then, in the app data folder (`~/.local/share/com.gmwester.bloodflow`):
1. Set `module-data/bleedingmaps.json` to `{"__settings":{"server":"custom","customServer":"http://127.0.0.1:8899/api/interpreter"}}`.
2. Add a view over the extract and two favourites. The test expects "Central Station" and "Market Square".
3. Run `MOCK_OSM_DB=/tmp/helsinki.json node tests/e2e/maps-e2e.mjs` with tauri-driver running, as `run-linux.sh` does.

Creating the file `/tmp/helsinki.json.changed` makes the mock report edits, which tests map updates.
