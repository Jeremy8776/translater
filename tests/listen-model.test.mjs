import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** The Chinese listening pack downloads 1.2 GB; every file must be pinned, sized and hashed before it is trusted. */
test('the listening pack manifest pins FireRedASR2 files to one immutable commit', () => {
    const manifest = require('../config/listen-model.json');
    assert.match(manifest.id, /^fire-red-asr2-/);
    assert.deepEqual(manifest.files.map(file => file.name).sort(), ['decoder.int8.onnx', 'encoder.int8.onnx', 'tokens.txt']);
    const commits = new Set();
    for (const file of manifest.files) {
        assert.ok(Number.isInteger(file.bytes) && file.bytes > 0, `${file.name} has a size`);
        assert.match(file.sha256, /^[0-9a-f]{64}$/, `${file.name} has a SHA-256`);
        const pinned = file.url.match(/^https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/([0-9a-f]{40})\/(.+)$/);
        assert.ok(pinned, `${file.name} is fetched over HTTPS from a pinned commit`);
        assert.equal(pinned[2], file.name, `${file.name} URL names the same file`);
        commits.add(pinned[1]);
    }
    assert.equal(commits.size, 1, 'all files come from the same commit');
});
