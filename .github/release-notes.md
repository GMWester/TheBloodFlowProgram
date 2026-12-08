The BloodFlow Program: a small app hub. Install it, then add the modules you need from **Library** inside the app.

## What's new in 1.2.2

- **Android: saving works again.** BloodFlow 1.2.1 saved files on Android as a long list of numbers, so drawings, models and projects showed "Not a BloodFlow document" (and file managers no preview). Files are saved correctly now; files damaged by 1.2.1 are repaired: module files automatically, your drawings and models when you open them (BleedingGallery has a **Repair the file** button).
- **Nothing zooms by accident:** pinching or Ctrl + scrolling no longer zooms a whole module; it zooms only the picture, drawing or map inside it.
- **Files open in BleedingGallery first**, and its **Open in…** button sends them on to the module you choose (BloodGraphics, BloodMedia …). Without BleedingGallery, the module that handles the file opens it. Settings › Files lets you choose a module per kind of file (pictures, videos, music, 3D models).
- **Android gallery:** BleedingGallery now finds your photos, videos and **music** by itself, shows a clear "Allow" button when Android does not let BloodFlow see them, and with "All files" access (optional) also your drawings, 3D models and other files in every folder. Adding folders works on Android too.
- **File previews on phones:** drawings, models and projects are saved as `name.bgsi.png` (and `.bgmm.png`, `.bmproj.png`), so file managers and gallery apps show their picture; BloodFlow still knows them as drawings.
- **Default app on Android:** Settings › Files › "Make BloodFlow the default app for" tells you which app opens pictures, videos, music or 3D models now and takes you to the place where Android lets you change it. More file types can be opened with BloodFlow (3D models).
- **Modules:** big downloads (offline maps) continue where they stopped and can be cancelled.
- **Module updates (in Library):** BleedingMaps 1.1 (offline maps of whole countries or parts of them, like other offline map apps: Sweden 830 MB or 5 parts of 90–240 MB), BleedingGallery 1.1, BloodGraphics 1.0.2 (rulers show negative numbers correctly), BloodMedia 1.0.1.

## Which file do I download?

| Device | Installer | Portable (no install, data stays next to the app) |
| --- | --- | --- |
| Windows 10/11, Intel or AMD (x64) | `BloodFlow_*_x64-setup.exe` (or `.msi`) | `BloodFlow_*_windows_x64_portable.zip` |
| Windows on ARM (arm64) | `BloodFlow_*_arm64-setup.exe` (or `.msi`) | `BloodFlow_*_windows_arm64_portable.zip` |
| macOS, Apple silicon and Intel | `BloodFlow_*_universal.dmg` | `BloodFlow_*_macos_universal_portable.zip` |
| Linux x86_64 | `.AppImage`, `.deb` (Debian/Ubuntu) or `.rpm` (Fedora/openSUSE) | `BloodFlow_*_linux_x86_64_portable.tar.gz` |
| Linux arm64 / aarch64 (Raspberry Pi 4/5 64-bit and others) | `_arm64.deb`, `aarch64.rpm` or `_aarch64.AppImage` | `BloodFlow_*_linux_aarch64_portable.tar.gz` |
| Linux armv7 (32-bit Raspberry Pi OS and others) | `_armhf.deb` or `armhfp.rpm` | `BloodFlow_*_linux_armv7_portable.tar.gz` |
| Android phones, tablets and Android XR | `BloodFlow_*_android_universal.apk` | — |
| Google Play upload | `BloodFlow_*_android.aab` | — |
| iPhone / iPad | `BloodFlow_*_ios_unsigned.ipa` (sideload with AltStore or Sideloadly) | — |

**Updates:** from 1.2.0, **Settings → Updates** downloads and installs new versions inside the app on Windows, macOS, Linux (AppImage, .deb, .rpm), Android and portable copies, then restarts; your modules and data stay. Android asks you to confirm the update (the first time, allow BloodFlow to install apps). iPhone/iPad get a download link.

**Windows:** the setup.exe asks whether to install for anyone who uses this computer (needs administrator rights) or only for you; the .msi installs for everyone.

**First launch:** macOS may say the app is from an unidentified developer. Right-click the app and choose **Open**. Windows SmartScreen may ask you to confirm; choose **More info → Run anyway**.
