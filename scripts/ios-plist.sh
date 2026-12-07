#!/bin/bash
# Adds iOS privacy texts and file sharing settings to the generated Xcode project's Info.plist
# (src-tauri/gen/apple is created by `tauri ios init` in CI). Run on macOS.
set -e
plist=$(find src-tauri/gen/apple -maxdepth 2 -name Info.plist -path '*_iOS*' | head -n1)
[ -n "$plist" ] || plist=$(find src-tauri/gen/apple -name Info.plist -not -path '*/build/*' | head -n1)
echo "Info.plist: $plist"
set_string() {
  /usr/libexec/PlistBuddy -c "Delete :$1" "$plist" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Add :$1 string '$2'" "$plist"
}
set_bool() {
  /usr/libexec/PlistBuddy -c "Delete :$1" "$plist" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Add :$1 bool $2" "$plist"
}
set_string NSLocationWhenInUseUsageDescription "Modules such as BleedingMaps show where you are on the map."
set_string NSCameraUsageDescription "Modules such as BloodStream use the camera for face tracking and recording."
set_string NSMicrophoneUsageDescription "Modules such as BloodStream use the microphone for lip sync and recording."
set_string NSPhotoLibraryUsageDescription "Modules such as BleedingGallery show your photos and videos."
set_string NSPhotoLibraryAddUsageDescription "Modules can save pictures and videos you create to your photo library."
# Files saved by modules appear in the Files app under On My iPhone > BloodFlow.
set_bool UIFileSharingEnabled true
set_bool LSSupportsOpeningDocumentsInPlace false
