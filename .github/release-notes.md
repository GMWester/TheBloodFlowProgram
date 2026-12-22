The BloodFlow Program: a small app hub. Install it, then add the modules you need from **Library** inside the app.

## What's new in 1.2.9

- **Modules in the right-click menu:** modules can add entries to your file manager's right-click menu. **BloodZip** (new in Library) is the first: **Add to an archive…** and **Make an archive here** on any files and folders, and **Open**, **Extract here** and **Extract to a folder** on .bfza archives and their parts. Where to find them:
  - Windows: in Explorer's right-click menu (on Windows 11 under **Show more options**);
  - macOS: Finder's **Quick Actions**;
  - Linux: Dolphin (a BloodZip submenu), GNOME Files and Caja (under **Scripts**), Nemo and Thunar.

  **Settings → Files → Right-click menu entries** turns them off, and removing a module removes its entries.
- **.bfza archives** (Blood Flow Zip Archives) open in BloodZip by double-click on macOS, iPhone, iPad and Android too.
- **New module (in Library): BloodZip 1.0** packs files and folders into .bfza archives as small as zstd makes them. Choose Fast, Balanced or Smallest; copies are stored once, small files are helped by BloodFlow's own dictionary, and an archive can be cut into parts by size or by number. It opens archives (and all their parts), takes out what you tick or everything, and checks every block.
- **Module updates (in Library):**
  - **BloodExtractor 1.4** takes the same out of many files at once: open twelve episodes, choose the formats once, and every file gives the same file types. Sound can now become AC-3, E-AC-3 (.eac3, .ec3), DTS, TrueHD (.thd) or WAV at its full depth, and Put together takes them into any new file. It also opens .bfza archives.
  - **BloodReEncoder 1.6** looks at and repairs .bfza archives.
- **Saving big files from modules:** a file a module writes into a folder in pieces is no longer copied whole for every piece.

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
