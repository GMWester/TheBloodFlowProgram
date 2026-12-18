The BloodFlow Program: a small app hub. Install it, then add the modules you need from **Library** inside the app.

## What's new in 1.2.7

- **A window for each file you open (Windows, macOS, Linux):** a file you open from the file manager while BloodFlow is open now gets a BloodFlow window of its own, so what you were doing stays open. A window that shows only BloodFlow's own pages (Home, Library, Settings) is used instead of a new one. Settings › Files › **Open files from other apps in a new window** switches it off. Phones and tablets are unchanged.
- **Module updates (in Library):**
  - **BloodExtractor 1.1:** **Line up** sound and subtitles from other files against a video (a live preview, start and speed, keep the pitch), and choose whether the parts that run past the video are cut or kept. Videos that streaming sites hid behind tiny pictures open with their real tracks.
  - **BloodReEncoder 1.4.1:** **Repair** takes videos out from behind the tiny pictures streaming sites put in front of them (other players showed only a 1×1 picture), and turns transport streams named .mp4 into real MP4s.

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
