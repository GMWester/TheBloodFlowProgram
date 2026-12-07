# End-to-end test (Linux desktop)

Drives the real app (WebKitGTK) through [tauri-driver](https://v2.tauri.app/develop/tests/webdriver/) and checks 24 behaviours:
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
