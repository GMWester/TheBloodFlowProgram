# BloodTemplate

Starting point for a BloodFlow module. Licensed under the GNU GPL v2.0 (see `LICENSE`).

- `manifest.json` describes the module (id, name, version, entry, icon, licence).
- `index.html` is the entry page. It loads the SDK from `/_sdk/bloodflow.js`.
- `glyph.svg` is the drawing in the middle of the icon; run
  `node scripts/module-icon.mjs glyph.svg icon.svg --title "BloodTemplate"` from the main branch to rebuild `icon.svg`.

Read `AI_GUIDE.md` on the `main` branch for the full module rules.
