const fs = require('node:fs');
const path = require('node:path');
const { register, copySources, configureRecognition, configureListening } = require('../plugins/with-translator-speech.cjs');
const { configureTranslation, copyTranslationSources } = require('../plugins/with-mlkit-translate.cjs');
const root = path.resolve(__dirname, '..');
const application = path.join(root, 'android/app/src/main/java/com/translater/app/MainApplication.kt');
if (!fs.existsSync(application)) throw new Error('Run Expo prebuild for Android first.');
copySources(root);
copyTranslationSources(root);
const gradlePath = path.join(root, 'android/app/build.gradle');
// Both native capabilities add a dependency; apply them through one read and write.
fs.writeFileSync(gradlePath, configureTranslation(configureRecognition(fs.readFileSync(gradlePath, 'utf8'))));
fs.writeFileSync(application, register(fs.readFileSync(application, 'utf8')));
const manifestPath = path.join(root, 'android/app/src/main/AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');
for (const action of ['android.speech.RecognitionService', 'android.intent.action.TTS_SERVICE']) {
    if (manifest.includes(action)) continue;
    if (!manifest.includes('<queries>')) throw new Error('Android manifest queries section missing.');
    manifest = manifest.replace('<queries>', `<queries>\n    <intent><action android:name="${action}"/></intent>`);
    fs.writeFileSync(manifestPath, manifest);
}
// Background listening: the microphone service and its permissions.
fs.writeFileSync(manifestPath, configureListening(fs.readFileSync(manifestPath, 'utf8')));

// Keep the system bar theme in step with plugins/with-system-bars.cjs for existing checkouts.
const stylesPath = path.join(root, 'android/app/src/main/res/values/styles.xml');
const anchor = '<style name="AppTheme" parent="Theme.AppCompat.DayNight.NoActionBar">';
let styles = fs.readFileSync(stylesPath, 'utf8');
if (!styles.includes(anchor)) throw new Error('Cannot find the AppTheme style to configure system bars.');
styles = styles.replace(/[ \t]*<item name="android:(statusBarColor|enforceNavigationBarContrast|enforceStatusBarContrast)"[^>]*>[^<]*<\/item>\r?\n/g, '');
styles = styles.replace(anchor, anchor
    + '\n    <item name="android:enforceNavigationBarContrast" tools:targetApi="29">false</item>'
    + '\n    <item name="android:enforceStatusBarContrast" tools:targetApi="29">false</item>');
fs.writeFileSync(stylesPath, styles);
