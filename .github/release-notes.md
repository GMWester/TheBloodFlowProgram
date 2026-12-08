The BloodFlow Program: a small app hub. Install it, then add the modules you need from **Library** inside the app.

## What's new in 1.2.1

- **New module BleedingGallery:** one gallery for photos, videos, music, 3D models and drawings, from your phone's library, your Pictures/Videos/Music folders and any folder you add. It is also the viewer BloodFlow opens these files in: zoom and photo details, video and music playback, 3D models of many formats (glTF, OBJ, STL, FBX, USDZ, Blender .blend and more) with animations, and conversion between 3D formats.
- **BloodGraphics 1.0:** the full vector editor (drawing tools, layers, rulers, symmetry, bones, shape keys, exports). Pictures, screenshots and camera photos convert into vectors that are identical to the original at 1:1. Update it from **Library**.
- **Linux:** videos and music in your folders now play inside modules.
- **Fixes:** a file opened with BloodFlow while it was starting is no longer lost; folders you add to a module can be kept after a restart; files inside shared folders can be handed to other modules; 32-bit ARM Linux packages update inside the app.
- **For modules:** `doc.stream` for `<video>`/`<audio>`, `files.folder.open`, `files.remember`, and `files.write` accepts Blobs.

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
