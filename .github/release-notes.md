The BloodFlow Program: a small app hub. Install it, then add the modules you need from **Library** inside the app.

## What's new in 1.2.8

- **Drag and drop:** drop files from your file manager onto a module and it opens them (every module that opens files: BleedingGallery, BloodConvert, BloodExtractor, BloodGraphics, BloodMedia, BloodReEncoder). While you drag, a frame says what will happen; files the module on screen cannot open go to the module that does, in a window of their own. Dropped on BloodFlow's own pages, files open as a double-click opens them (Windows, macOS, Linux).
- **Modules can save many files into one folder:** a module that writes several files (the parts of a split file, an unpacked archive) asks once for a folder instead of showing a save dialog for every file, and writes big files piece by piece, so they never have to fit in memory (Windows, macOS, Linux, and Android with "All files" access).
- **Module updates (in Library):**
  - **BloodReEncoder 1.5:** **Repair** gives back what a file really is, whatever its name (a transport stream named .mp4 or .txt stays a transport stream), and takes any file: Word, Excel, PowerPoint, OpenDocument and other ZIP-based files, PDFs, .gz and .tar archives and text files are rebuilt from what survived, and about 70 other kinds are recognised and checked. A program named as a document is warned about, and a web page saved instead of a download is explained.
  - **BloodExtractor 1.2:** joins split parts (.001, .002 … and ZIP volumes) and opens what is inside them at once, and cuts any file into parts by number or by size.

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
