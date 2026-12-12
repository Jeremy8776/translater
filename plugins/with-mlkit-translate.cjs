const { withAppBuildGradle, withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

/**
 * On-device translation through ML Kit.
 *
 * Kept separate from the speech plugin because it is a different capability with a
 * different failure mode: speech needs a pinned local runtime and verified model files,
 * whereas ML Kit resolves from Maven and manages its own language packs. Version is pinned
 * so a rebuild months from now produces the same translator.
 */
const DEPENDENCY = 'implementation("com.google.mlkit:translate:17.0.3")';

/** Add the dependency once; a second sync must not duplicate it. */
function configureTranslation(contents) {
    if (contents.includes(DEPENDENCY)) return contents;
    if (!contents.includes('dependencies {')) throw new Error('Cannot find Android dependencies.');
    return contents.replace('dependencies {', 'dependencies {\n    ' + DEPENDENCY);
}

/** Keep the project-owned Java source reproducible after an Expo prebuild. */
function copyTranslationSources(root) {
    const destination = path.join(root, 'android/app/src/main/java/com/translater/translation');
    fs.mkdirSync(destination, { recursive: true });
    fs.copyFileSync(
        path.join(root, 'native/translation/MlKitTranslatorModule.java'),
        path.join(destination, 'MlKitTranslatorModule.java'),
    );
}

module.exports = function withMlKitTranslate(config) {
    config = withAppBuildGradle(config, mod => {
        mod.modResults.contents = configureTranslation(mod.modResults.contents);
        return mod;
    });
    return withDangerousMod(config, ['android', async mod => {
        copyTranslationSources(mod.modRequest.projectRoot);
        return mod;
    }]);
};
module.exports.configureTranslation = configureTranslation;
module.exports.copyTranslationSources = copyTranslationSources;
