import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

/** Native translation is faked; these tests never load a model. */
function fixture({ ready = true, translate } = {}) {
    const calls = [];
    const native = {
        ready: async () => ready,
        translate: translate ?? (async (text, from, to) => { calls.push([text, from, to]); return `hy:${text}`; }),
    };
    const { createLlmEngine } = sourceLoader({ 'react-native': { Platform: { OS: 'android' }, NativeModules: { LlmTranslator: native } } })('src/services/engines/llmEngine.ts');
    const fallbackCalls = [];
    const fallback = {
        id: 'on-device', offline: true, isReady: () => true,
        translate: async request => { fallbackCalls.push(request.text); return { text: `mlkit:${request.text}`, from: request.from, to: request.to, engine: 'on-device' }; },
    };
    return { createLlmEngine, calls, fallback, fallbackCalls };
}

test('an installed model translates Chinese and English with the language codes the native side expects', async () => {
    const f = fixture();
    const engine = f.createLlmEngine(() => ({ from: 'CHINESE', to: 'ENGLISH' }), f.fallback);
    await engine.prepare();
    const result = await engine.translate({ text: '红烧肉', from: 'CHINESE', to: 'ENGLISH' });
    assert.equal(result.text, 'hy:红烧肉');
    assert.equal(result.engine, 'hy-mt2');
    assert.deepEqual(f.calls, [['红烧肉', 'ZH', 'EN']]);
});

test('a phrase the model cannot translate falls back to ML Kit instead of being lost', async () => {
    const f = fixture({ translate: async () => { throw new Error('native failure'); } });
    const engine = f.createLlmEngine(() => ({ from: 'ENGLISH', to: 'CHINESE' }), f.fallback);
    await engine.prepare();
    const result = await engine.translate({ text: 'How many did you make?', from: 'ENGLISH', to: 'CHINESE' });
    assert.equal(result.engine, 'on-device');
    assert.deepEqual(f.fallbackCalls, ['How many did you make?']);
});

test('without the model file, or for another pair, ML Kit translates', async () => {
    const missing = fixture({ ready: false });
    const engine = missing.createLlmEngine(() => ({ from: 'CHINESE', to: 'ENGLISH' }), missing.fallback);
    await engine.prepare();
    assert.equal(engine.isReady(), true, 'ready through the fallback');
    assert.equal((await engine.translate({ text: '你好', from: 'CHINESE', to: 'ENGLISH' })).engine, 'on-device');
    assert.deepEqual(missing.calls, []);

    const other = fixture();
    const japanese = other.createLlmEngine(() => ({ from: 'JAPANESE', to: 'ENGLISH' }), other.fallback);
    await japanese.prepare();
    assert.equal((await japanese.translate({ text: 'こんにちは', from: 'JAPANESE', to: 'ENGLISH' })).engine, 'on-device');
    assert.deepEqual(other.calls, []);
});

test('with no fallback and no model the engine is not ready', async () => {
    const f = fixture({ ready: false });
    const engine = f.createLlmEngine(() => ({ from: 'CHINESE', to: 'ENGLISH' }));
    await engine.prepare();
    assert.equal(engine.isReady(), false);
    await assert.rejects(engine.translate({ text: '你好', from: 'CHINESE', to: 'ENGLISH' }), /could not translate/);
});
