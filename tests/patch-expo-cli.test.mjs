import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { patchNpmUtils } = require('../scripts/patch-expo-cli.cjs');

const call = 'await pipeline(stream, transformStream, (0, _tar().extract)({\n        cwd,\n    }, fileList));';

test('the tar call is changed once, and a second install leaves it alone', () => {
    const patched = patchNpmUtils(call);
    assert.ok(patched.includes('(source)=>(0, _tar().extract)({\n        input: source,\n        cwd,'));
    assert.equal(patchNpmUtils(patched), patched);
});

test('an Expo CLI that unpacks differently stops the install', () => {
    assert.throws(() => patchNpmUtils('await unpack(stream);'), /no longer unpacks templates/);
});

test('the installed Expo CLI unpacks a template with the installed tar', async () => {
    const fromCli = createRequire(createRequire(require.resolve('expo/package.json')).resolve('@expo/cli/package.json'));
    const { extractLocalNpmTarballAsync } = fromCli('./build/src/utils/npm.js');
    const folder = mkdtempSync(path.join(tmpdir(), 'expo-tar-'));
    try {
        mkdirSync(path.join(folder, 'package/ios/HelloWorld'), { recursive: true });
        writeFileSync(path.join(folder, 'package/gitignore'), 'node_modules');
        writeFileSync(path.join(folder, 'package/ios/HelloWorld/Info.txt'), 'info');
        writeFileSync(path.join(folder, 'package/skipped.txt'), 'no');
        const archive = path.join(folder, 'template.tgz');
        await fromCli('tar').create({ file: archive, gzip: true, cwd: folder }, ['package']);
        const out = path.join(folder, 'out');
        const checksum = await extractLocalNpmTarballAsync(archive, { cwd: out, name: 'Demo', filter: (name) => !name.endsWith('skipped.txt') });
        assert.match(checksum, /^[a-f0-9]{32}$/);
        assert.equal(readFileSync(path.join(out, '.gitignore'), 'utf8'), 'node_modules');
        assert.equal(readFileSync(path.join(out, 'ios/Demo/Info.txt'), 'utf8'), 'info');
        assert.equal(existsSync(path.join(out, 'skipped.txt')), false);

        const cut = path.join(folder, 'cut.tgz');
        const whole = readFileSync(archive);
        writeFileSync(cut, whole.subarray(0, whole.length >> 1));
        await assert.rejects(extractLocalNpmTarballAsync(cut, { cwd: path.join(folder, 'cut'), name: 'Demo' }));
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
});
