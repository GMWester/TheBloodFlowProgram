# End-to-end test (Linux desktop)

Drives the real app (WebKitGTK) through [tauri-driver](https://v2.tauri.app/develop/tests/webdriver/) and checks 24 behaviours (plus 15 more for BleedingMaps in maps-e2e.mjs):
- install from the module library, desktop shortcuts, module storage, unloading a closed module
- widget board, module settings, desktop widget windows, OLED theme, compact navigation
- single-instance `--module` launch, uninstall

Every test gets a home folder, a display, a D-Bus session and a driver of its own, so nothing of yours is touched, and
they run at the same time (about a minute; the folders stay in `$TMPDIR`).

```bash
sudo apt-get install -y libwebkit2gtk-4.1-dev webkit2gtk-driver xvfb dbus-x11 imagemagick x11-utils
cargo install tauri-driver --locked
npm ci && npm i --no-save webdriverio@9
bash tests/e2e/run-linux.sh                      # builds, then all tests
bash tests/e2e/run-linux.sh --no-build start     # only some: main, windows, start, java
```

## Start test
`start-e2e.sh` starts BloodFlow by opening a file, and again with another file 0.05 to 0.5 s later, while the first start is
still going on: one window, every file once.

## Java test
`java-e2e.mjs` installs BloodTestJava from the fixture library. Its small program (`Talk.java`; `talk.jar` is built with
`javac --release 8`) runs with Mojang's real Java 21 (downloaded, about 110 MB): the question and both answers, output and
input, Stop in the bar, leaving with Stay and Close, the settings, closing while the question is open, loading the module
anew, and BloodFlow killed hard. After each, no process of it may be left.

## Windows test (computers: a window for each file opened from outside)
`windows-e2e.mjs` sets the module library to `tests/e2e/fixtures/registry.json`, too, and installs BloodTestFiles (it opens
`.bftest` files and lists them). Second launches with files check: a file goes to an idle window, a busy one makes a new
window (titled after the file), files opened together share one, the setting keeps them in the main window, windows follow
each other's settings, and the app keeps running when the main window closes (13 checks). WebDriver's close only closes the
page, so the test waits for the window's report before closing it.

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
