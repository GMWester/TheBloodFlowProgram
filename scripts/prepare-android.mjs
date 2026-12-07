#!/usr/bin/env node
// Applies BloodFlow's changes to the generated Android project (src-tauri/gen/android).
// Safe to run many times. Run it after `npx tauri android init` if you ever regenerate.
//
//  1. Android XR: declares the app works on Android XR headsets (as a panel in Home Space)
//     without requiring XR hardware, so it still installs on every phone and tablet.
//  2. Release signing: signs release APK/AAB with the keystore described in
//     gen/android/keystore.properties (written by CI from GitHub secrets, never committed).
//     Same key every release = updates install over the previous version.
//  3. Icons: refreshes launcher icons from src-tauri/icons/app-icon.svg.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const gen = join(root, 'src-tauri', 'gen', 'android');
if (!existsSync(gen)) {
  console.error('src-tauri/gen/android does not exist. Run `npx tauri android init` first.');
  process.exit(1);
}

// ------------------------------------------------------------------ manifest
const manifestPath = join(gen, 'app', 'src', 'main', 'AndroidManifest.xml');
let manifest = readFileSync(manifestPath, 'utf8');
if (!manifest.includes('android.software.xr.api.spatial')) {
  manifest = manifest.replace(
    '<uses-feature android:name="android.software.leanback" android:required="false" />',
    `<uses-feature android:name="android.software.leanback" android:required="false" />

    <!-- Android XR: runs as a 2D panel in Home Space; XR hardware is optional. -->
    <uses-feature android:name="android.software.xr.api.spatial" android:required="false" />
    <!-- Touch screens are optional too (XR headsets, TVs, Chromebooks with a mouse). -->
    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />`,
  );
}
if (!manifest.includes('PROPERTY_XR_ACTIVITY_START_MODE')) {
  manifest = manifest.replace(
    /(<application[\s\S]*?>)/,
    `$1
        <!-- Android XR: open in Home Space as a resizable panel next to other apps. -->
        <property
            android:name="android.window.PROPERTY_XR_ACTIVITY_START_MODE"
            android:value="XR_ACTIVITY_START_MODE_HOME_SPACE" />`,
  );
}
if (!manifest.includes('android:resizeableActivity')) {
  manifest = manifest.replace('android:name=".MainActivity"', 'android:name=".MainActivity"\n            android:resizeableActivity="true"');
}
writeFileSync(manifestPath, manifest);

// ------------------------------------------------------------------ signing
const gradlePath = join(gen, 'app', 'build.gradle.kts');
let gradle = readFileSync(gradlePath, 'utf8');
if (!gradle.includes('keystore.properties')) {
  if (!gradle.includes('import java.io.FileInputStream')) gradle = 'import java.io.FileInputStream\n' + gradle;
  gradle = gradle.replace(
    /android \{\n/,
    `// Release signing (BloodFlow): CI writes keystore.properties from GitHub secrets.
val keystorePropertiesFile = rootProject.file("keystore.properties")
val keystoreProperties = Properties().apply {
    if (keystorePropertiesFile.exists()) FileInputStream(keystorePropertiesFile).use { load(it) }
}

android {
    signingConfigs {
        if (keystorePropertiesFile.exists()) {
            create("release") {
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
                storeFile = file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
            }
        }
    }
`,
  );
  gradle = gradle.replace(
    /getByName\("release"\) \{\n/,
    `getByName("release") {
            if (keystorePropertiesFile.exists()) {
                signingConfig = signingConfigs.getByName("release")
            }
`,
  );
}
writeFileSync(gradlePath, gradle);

// ------------------------------------------------------------------ icons
if (!process.argv.includes('--no-icons')) {
  execSync('npx tauri icon src-tauri/icons/app-icon.svg -o src-tauri/icons --fit contain', { cwd: root, stdio: 'inherit' });
}
console.log('Android project prepared (XR manifest, release signing, icons).');
