#!/usr/bin/env node
// Applies BloodFlow's changes to the generated Android project (src-tauri/gen/android).
// Safe to run many times. Run it after `npx tauri android init` if you ever regenerate.
//
//  1. Android XR: declares the app works on Android XR headsets (as a panel in Home Space)
//     without requiring XR hardware, so it still installs on every phone and tablet.
//  2. Release signing: signs release APK/AAB with the keystore described in
//     gen/android/keystore.properties (written by CI from GitHub secrets, never committed).
//     Same key every release = updates install over the previous version.
//  4. App icon styles: the launcher entry moves to four activity-aliases (dark, light,
//     OLED, see-through) so Settings > Appearance > App icon can switch between them.
//  3. Icons: launcher icons from src-tauri/icons/icon-manifest.json (logo inside the
//     adaptive-icon safe zone, on the app's dark #262626 background, never cropped).
//  5. Opening files: MainActivity accepts "Open with" / "Share" for BloodFlow documents
//     (.bgsi, .bgmm, .bmproj) and for pictures, videos, audio and 3D models, which the app
//     hands to the module that opens them. Reading the photo library by file path also
//     needs requestLegacyExternalStorage on Android 10.
import { readFileSync, writeFileSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const gen = join(root, 'src-tauri', 'gen', 'android');
if (!existsSync(gen)) {
  console.error('src-tauri/gen/android does not exist. Run `npx tauri android init` first.');
  process.exit(1);
}

// ------------------------------------------------------------------ icons
if (!process.argv.includes('--no-icons')) {
  execSync('npx tauri icon src-tauri/icons/icon-manifest.json -o src-tauri/icons', { cwd: root, stdio: 'inherit' });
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
// ------------------------------------------------------------------ app icon styles
if (!manifest.includes('.IconDark')) {
  // The launcher entry moves from MainActivity to the aliases below.
  manifest = manifest.replace(
    /\s*<intent-filter>\s*<action android:name="android.intent.action.MAIN" \/>\s*<category android:name="android.intent.category.LAUNCHER" \/>[\s\S]*?<\/intent-filter>/,
    '',
  );
  const alias = (name, icon, enabled) => `
        <activity-alias
            android:name=".${name}"
            android:enabled="${enabled}"
            android:exported="true"
            android:icon="@mipmap/${icon}"
            android:label="@string/app_name"
            android:targetActivity=".MainActivity">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />
            </intent-filter>
        </activity-alias>`;
  manifest = manifest.replace(
    /(<\/activity>)/,
    `$1

        <!-- App icon styles (Settings > Appearance > App icon); exactly one is enabled. -->${alias('IconDark', 'ic_launcher', 'true')}${alias('IconLight', 'ic_launcher_light', 'false')}${alias('IconOled', 'ic_launcher_oled', 'false')}${alias('IconClear', 'ic_launcher_clear', 'false')}`,
  );
}
// ------------------------------------------------------------------ opening files
// 1.2.2 adds 3D files to the first filter, 1.2.4 pictures, videos and sound that phones do not
// know by name (.jxl, .heic, .mkv, .ac3, .rm, .mxf ...), 1.2.5 the filters for file managers
// that give neither a name nor a type (Samsung's My Files), 1.2.6 .bmmf, 1.2.9 .bfza: rebuild the block when it is older.
// From 1.2.5 the block carries its version and ends with <!-- /bloodflow-open-files -->.
const OPEN_FILES = 'bloodflow-open-files 1.2.9';
if (manifest.includes('bloodflow-open-files') && !manifest.includes(OPEN_FILES)) {
  manifest = manifest.includes('<!-- /bloodflow-open-files -->')
    ? manifest.replace(/\s*<!-- bloodflow-open-files[\s\S]*?<!-- \/bloodflow-open-files -->/, '')
    : manifest.replace(/\s*<!-- bloodflow-open-files:[\s\S]*?<\/intent-filter>\s*<intent-filter>[\s\S]*?<\/intent-filter>/, '');
}
if (!manifest.includes('bloodflow-open-files')) {
  // BloodFlow documents, 3D files and the pictures, videos and sound that phones often hand over
  // as application/octet-stream because they do not know them by name.
  const ours = ['bgsi', 'bgmm', 'bmproj', 'bmmf', 'bfza', 'glb', 'gltf', 'vrm', 'obj', 'stl', 'ply', 'fbx', 'dae', '3ds', '3mf', 'usdz', 'blend',
    'jxl', 'jxr', 'wdp', 'hdp', 'heic', 'heif', 'avif', 'psd', 'exr', 'hdr', 'tga', 'qoi', 'pcx', 'pnm', 'ppm', 'pgm', 'pbm', 'pam', 'pfm', 'dds',
    'dng', 'cr2', 'cr3', 'nef', 'arw', 'orf', 'rw2', 'raf',
    'mkv', 'webm', 'avi', 'wmv', 'asf', 'flv', 'f4v', 'ts', 'm2ts', 'mts', 'vob', 'ogv', 'mpg', 'mpeg', 'm2v', 'divx',
    'rm', 'rmvb', 'mxf', 'dv', 'ivf', 'y4m', 'nut', 'bik', 'smk', 'wtv', 'gxf', 'h264', 'h265', 'hevc',
    'ac3', 'eac3', 'ec3', 'dts', 'thd', 'mlp', 'mka', 'ape', 'wv', 'tta', 'opus', 'weba', 'oga', 'dsf', 'w64', 'ra'];
  // Android's pathPattern stops ".*" at the first dot, so one pattern per number of dots
  // before the extension (folders like com.whatsapp, names like "Photo 08.01.bgsi"), plus
  // pathSuffix, which Android 12+ matches exactly (older versions ignore it).
  const dots = (n) => '.*\\\\.'.repeat(n + 1);
  const pathPatterns = (ext) => [0, 1, 2, 3, 4, 5].map((n) => `<data android:pathPattern="${dots(n)}${ext}" />`).concat(`<data android:pathSuffix=".${ext}" />`).join('\n                ');
  // Android matches a filter with a mimeType only when the intent has a type, and a filter
  // without one only when it has none, so each filter below comes twice.
  const byName = `
                <data android:scheme="content" />
                <data android:scheme="file" />
                <data android:host="*" />
                ${ours.map(pathPatterns).join('\n                ')}`;
  const mediaStore = `
                <data android:scheme="content" />
                <data android:host="media" />
                <data android:pathPrefix="/external/file/" />
                <data android:pathPrefix="/external_primary/file/" />
                <data android:pathPattern="/.*/file/.*" />
                <data android:pathPattern="/.*/downloads/.*" />`;
  const filters = `
            <!-- ${OPEN_FILES}: documents and media other apps hand to BloodFlow -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />${byName}
                <data android:mimeType="*/*" />
            </intent-filter>
            <!-- the same for apps that send no type at all (old file managers, file: links) -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />${byName}
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
                <data android:mimeType="video/*" />
                <data android:mimeType="audio/*" />
                <data android:mimeType="model/*" />
                <data android:mimeType="image/x-bgsi" />
                <data android:mimeType="model/x-bgmm" />
                <data android:mimeType="application/x-bloodmedia" />
                <data android:mimeType="application/x-blender" />
            </intent-filter>
            <!-- bloodflow-open-any: file managers that give neither name nor type. Samsung's My Files
                 opens files it does not know as content://media/external/file/<id> with an empty
                 type, so nothing tells .bgsi from .pdf until the app asks for the name: BloodFlow
                 is offered for those and hands what no module opens on to another app. -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />${mediaStore}
                <data android:mimeType="*/*" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />${mediaStore}
            </intent-filter>
            <!-- files whose type the sending app does not know either (any file manager) -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:scheme="content" />
                <data android:scheme="file" />
                <data android:mimeType="application/octet-stream" />
            </intent-filter>
            <!-- /bloodflow-open-files -->`;
  manifest = manifest.replace(/(android:name="\.MainActivity"[\s\S]*?>)/, `$1${filters}`);
}
if (!manifest.includes('requestLegacyExternalStorage')) {
  manifest = manifest.replace(/<application/, '<application\n        android:requestLegacyExternalStorage="true"');
}
writeFileSync(manifestPath, manifest);

// Icon resources for the styles: same foreground, different background layer.
const res = join(gen, 'app', 'src', 'main', 'res');
const styles = { light: '#FFF2F2F3', oled: '#FF000000', clear: '#00000000' };
writeFileSync(join(res, 'values', 'ic_launcher_styles.xml'), `<?xml version="1.0" encoding="utf-8"?>
<!-- App icon style backgrounds (see scripts/prepare-android.mjs) -->
<resources>
${Object.entries(styles).map(([k, c]) => `  <color name="ic_launcher_background_${k}">${c}</color>`).join('\n')}
</resources>
`);
for (const k of Object.keys(styles)) {
  writeFileSync(join(res, 'mipmap-anydpi-v26', `ic_launcher_${k}.xml`), `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
  <background android:drawable="@color/ic_launcher_background_${k}"/>
</adaptive-icon>
`);
}
// Android 7.x (no adaptive icons) shows the plain logo for every style.
for (const d of readdirSync(res).filter((n) => n.startsWith('mipmap-') && n !== 'mipmap-anydpi-v26')) {
  const src = join(res, d, 'ic_launcher.png');
  if (existsSync(src)) for (const k of Object.keys(styles)) copyFileSync(src, join(res, d, `ic_launcher_${k}.png`));
}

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

console.log('Android project prepared (icons, icon styles, XR manifest, release signing).');
