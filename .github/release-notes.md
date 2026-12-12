The BloodFlow Program: a small app hub. Install it, then add the modules you need from **Library** inside the app.

## What's new in 1.2.5

- **Open .bgsi, .jxl and other files from Samsung's My Files (and other file managers):** BloodFlow is now offered when you tap a file whose type the file manager does not know. My Files sends such files with neither a name nor a type, so BloodFlow is listed for every file it opens. BloodFlow then reads the real name: files that one of your modules opens go straight to it, and for anything else BloodFlow offers **Open with another app**. Apps that send a file with no type at all, or as `application/octet-stream`, now offer BloodFlow too.
- **Module updates (in Library):**
  - **BloodGraphics 1.3**: infinite zoom. Draw inside a drawing inside a drawing, as deep as you like. Brush widths are set on the screen, so the brush stays the same size on screen however far you zoom in, and the lines it draws can be infinitely small.
  - **BleedingGallery 1.4.2**: shows drawings with zoom frames, and its own player also plays MXF, DV, RealMedia, NUT, IVF, Y4M, WTV, GXF, ProRes, DNxHD, Cinepak, Indeo and more, makes thumbnails of those videos, and plays sound the device cannot decode.
  - **BloodMedia 1.0.4** and **BloodConvert 1.1.1**: read drawings made with BloodGraphics 1.3.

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
