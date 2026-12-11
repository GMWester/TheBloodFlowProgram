<p align="center"><img src="src/assets/logo.svg" width="140" alt="The BloodFlow Program logo"></p>

# The BloodFlow Program

The BloodFlow Program is a collection of multi-purpose apps and programs for all major platforms, delivered as **one small app with optional modules**.

Install the base app, then open **Library** inside it and add only the modules you want. Each module:
- is stored on your device,
- gets a shortcut on your desktop or home screen if you like,
- and is only loaded while you have it open, so the app stays light.

## Download

Get the newest version from **[Releases](https://github.com/GMWester/TheBloodFlowProgram/releases/latest)**.

| Device | Installer | Portable |
| --- | --- | --- |
| Windows x64 / arm64 | `*_x64-setup.exe`, `*_arm64-setup.exe` (or `.msi`) | `*_windows_x64_portable.zip`, `*_windows_arm64_portable.zip` |
| macOS (Apple silicon + Intel) | `*_universal.dmg` | `*_macos_universal_portable.zip` |
| Linux x86_64 / arm64 / armv7 | `.AppImage`, `.deb`, `.rpm` | `*_linux_<arch>_portable.tar.gz` |
| Android phones, tablets, Android XR | `*_android_universal.apk` | — |
| iPhone / iPad | `*_ios_unsigned.ipa` (sideload) | — |

**Portable** copies keep all data in a `BloodFlowData` folder next to the app, so they run from a USB stick without installing.

## Features

- **Modules on demand**: install, update and remove modules from inside the app. Updates can be automatic.
- **Shortcuts**: each module can get its own desktop and Start-menu/app-menu shortcut (Windows, macOS, Linux) or a home-screen shortcut (Android).
- **Widgets**: modules can provide widgets for:
  - the in-app widget board (all platforms),
  - desktop widgets (Windows, macOS, Linux),
  - Android home-screen widgets.
- **Themes**: Light, Dark (neutral grey), OLED black, Match system, and **Custom**. In Custom you choose every colour, and modules and widgets can each get their own colours, or follow or match others.
- **Module settings**: settings from your modules appear in the app's own Settings page.
- **Default app in one click**: Settings › Files › Make BloodFlow the default (Windows, macOS, Linux) makes BloodFlow open every kind of file its modules handle; on Android, Check all shows which app has each kind and where to change it.
- **App icon style**: dark, light, OLED black or see-through.
- **Compact navigation**: on phones and tablets one small menu button in a corner replaces the sidebar, so modules get the whole screen.
- **Updates**: Settings › Updates downloads and installs new versions inside the app on Windows, macOS, Linux (AppImage, .deb, .rpm), Android and portable copies, then restarts. Your modules and data stay. (iPhone/iPad can only get a download link.)
- **Install for everyone or just you** (Windows setup.exe): the installer asks whether to install for anyone who uses the computer (Program Files, needs administrator rights) or only for you. The .msi always installs for everyone.

## Official modules

| Module | What it does |
| --- | --- |
| BloodNotes | Notes that save as you type, pinning, search, export. Widget: pinned note. |
| BloodCalc | Scientific calculator and graphing: functions, variables, equations, calculus, statistics, bases; graphs with roots and extrema. Widget: quick calc. |
| BloodClock | Timers and stopwatch. Widgets: clock, next timer. |
| BloodGraphics | Vector image editor with infinite zoom (draw inside drawings at any depth, with line widths that follow the screen so they get as fine as you zoom): drawing tools, layers, real-world units and rulers (perspective, curves, formulas), symmetry axes, bones and shape keys. Turns pictures, screenshots and camera photos into vectors identical to the original at 1:1. Saves .bgsi documents (PNG previews for file managers); exports SVG, PDF, PNG, JPEG, WebP. |
| BleedingGallery | Gallery and viewer for photos, videos, music, 3D models (glTF, OBJ, STL, FBX, USDZ, Blender .blend and more), drawings and video projects, from the phone's library and whole storage (memory cards and USB drives too), your standard folders and folders you add. Plays videos the system cannot (HEVC, MPEG-2, Xvid, WMV, MPEG-TS, RealMedia, ProRes …) with its own player, a video with its sound from another file (an .ac3 next to the video …) and sound the system cannot play (AC-3, DTS, TrueHD …), with volume up to 500 %. Files opened with BloodFlow come here first; Open in… sends them to another module. Converts 3D models between formats and repairs files damaged by BloodFlow 1.2.1 on Android. |
| BloodMedia | Video editing and animation on a timeline with keyframes (videos, sound, pictures, titles, BloodGraphics drawings with their shape keys and bones, 3D models), export to MP4 or WebM; VTubing with 2D and 3D models (.bgmm, VRM, glTF, Blender .blend …) that follow your face, voice and triggers; screen, camera and voice recording and screenshots. |
| BleedingMaps | Offline OpenStreetMap maps like other offline map apps: whole countries and regions or parts of big ones (Sweden 792 MB, or 5 parts of 86–231 MB), plus every detail for small areas you choose. Smooth to move, zoom and turn; a compass and an arrow that points where the phone faces; restaurants, shops, banks and other places with their own icons. GPS location, search for streets, addresses and places anywhere in your maps (also for the start and destination of a route), saved places, offline walking/cycling/driving/wheelchair directions, map updates. Widget: around you. |
| BloodConvert | Turns pictures of any format the app reads (also BloodGraphics .bgsi drawings) into JPEG XL or JPEG XR, lossless or lossy, and into PNG, WebP, JPEG and .bgsi drawings. Many files at once, saved one by one or as one ZIP file. |

## For developers and AI agents

Everything about the architecture, the module format, the SDK, widgets, settings, building and releasing is in **[AI_GUIDE.md](AI_GUIDE.md)**. Modules live on their own branches, one branch per module, named after the module.

```bash
npm ci
npx tauri dev       # run from source
```

## Licence

- The main app is covered by [LICENSE](LICENSE). That licence applies to the main app only.
- **All modules are licensed under the GNU General Public License v2.0**. So are the module template (`module-template/`) and the module SDK (`src/sdk/`).
- The bundled Archivo font is under the SIL Open Font License 1.1.
