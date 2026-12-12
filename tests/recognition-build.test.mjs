import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { configureRecognition } = require('../plugins/with-translator-speech.cjs');

test('fresh prebuild and repeated sync preserve unrelated Android configuration', () => {
    const original = 'android { namespace "example" }\ndependencies {\n implementation("existing:library:1")\n}';
    const configured = configureRecognition(original);
    assert.ok(configured.includes('implementation("existing:library:1")'));
    assert.ok(configured.includes('implementation files("libs/sherpa-onnx-2.0.2.aar")'));
    assert.ok(configured.includes('abiFilters.add("arm64-v8a")'));
    assert.ok(configured.includes('"**/x86/**"'));
    assert.equal(configureRecognition(configured), configured);
});

test('recognition model files are pinned with full digests, sizes and an immutable revision', () => {
    const manifest = JSON.parse(readFileSync('config/recognition-model.json', 'utf8'));
    assert.match(manifest.revision, /^[a-f0-9]{40}$/);
    assert.ok(manifest.baseUrl.endsWith(`/${manifest.revision}/`));
    assert.equal(new Set(manifest.files.map(file => file.name)).size, 4);
    for (const file of manifest.files) {
        assert.match(file.sha256, /^[a-f0-9]{64}$/);
        assert.match(file.name, /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
        assert.ok(Number.isSafeInteger(file.bytes) && file.bytes > 0);
    }
    assert.equal(manifest.files.reduce((sum, file) => sum + file.bytes, 0), 198270793);
});

test('the manifest gains the background listening service and its permissions once', () => {
    const { configureListening } = require('../plugins/with-translator-speech.cjs');
    const original = '<manifest>\n  <uses-permission android:name="android.permission.RECORD_AUDIO"/>\n  <application>\n    <activity android:name=".MainActivity"/>\n  </application>\n</manifest>';
    const configured = configureListening(original);
    for (const permission of ['FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_MICROPHONE', 'WAKE_LOCK', 'POST_NOTIFICATIONS']) {
        assert.equal(configured.split(`"android.permission.${permission}"`).length, 2, permission);
    }
    assert.ok(configured.includes('android:name="com.translater.recognition.ListeningService" android:foregroundServiceType="microphone" android:exported="false"'));
    assert.ok(configured.includes('android.permission.RECORD_AUDIO') && configured.includes('.MainActivity'));
    // The NPU trial's vendor library is declared once and optional, so phones without it still install.
    assert.equal(configured.split('<uses-native-library android:name="libcdsprpc.so" android:required="false"/>').length, 2);
    assert.equal(configureListening(configured), configured);
});
