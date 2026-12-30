/**
 * Lets Expo CLI (SDK 54) unpack the project template with tar 8. Runs after every npm install.
 *
 * Expo CLI 54 is written for tar 7, which has known security holes and no fixed release, so package.json overrides it
 * to tar 8. There, extract() returns a promise instead of a stream, and Expo CLI passes the result to
 * stream.pipeline() as the destination, which breaks "expo prebuild". pipeline() also takes a function as the
 * destination, so this changes that one call to a function that hands tar the incoming data.
 *
 * shortcut: edits an installed file, tied to the wording of Expo CLI 54. It stops the install when it finds neither the
 * old nor the new call. Delete it and the tar override on moving to an Expo SDK that does not use tar 7.
 */
const fs = require('node:fs');
const path = require('node:path');

const BEFORE = 'transformStream, (0, _tar().extract)({';
const AFTER = 'transformStream, (source)=>(0, _tar().extract)({\n        input: source,';

/** The patched text of Expo CLI's utils/npm.js, unchanged if it was patched before. */
function patchNpmUtils(text) {
    if (text.includes(AFTER)) return text;
    if (text.split(BEFORE).length !== 2) {
        throw new Error('Expo CLI no longer unpacks templates the way scripts/patch-expo-cli.cjs expects. Check whether it still needs tar 7, then update or delete that script.');
    }
    return text.replace(BEFORE, AFTER);
}

if (require.main === module) {
    const expo = path.dirname(require.resolve('expo/package.json'));
    const cli = path.dirname(require.resolve('@expo/cli/package.json', { paths: [expo] }));
    const file = path.join(cli, 'build/src/utils/npm.js');
    const text = fs.readFileSync(file, 'utf8');
    const patched = patchNpmUtils(text);
    if (patched !== text) fs.writeFileSync(file, patched);
}

module.exports = { patchNpmUtils };
