import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

function engineFixture(check) {
    const pair = { from: 'ENGLISH', to: 'CHINESE' };
    const native = { isReady: check, translate: async () => '你好' };
    const load = sourceLoader({ 'react-native': { Platform: { OS: 'android' }, NativeModules: { MlKitTranslator: native } } });
    const engine = load('src/services/engines/onDeviceEngine.ts').createOnDeviceEngine(() => pair);
    return { pair, engine, Registry: load('src/services/translationEngine.ts').EngineRegistry };
}

test('downloaded packs are ready for the very first phrase after preparation', async () => {
    const h = engineFixture(async () => true);
    await h.engine.prepare();
    const registry = new h.Registry(); registry.register(h.engine);
    registry.register({ id: 'cloud', offline: false, isReady: () => true });
    assert.equal(registry.select(true, true).id, 'on-device');
});

test('a readiness result for a previous pair cannot enable a new language pair', async () => {
    let resolve;
    const h = engineFixture(() => new Promise(done => { resolve = done; }));
    const prepared = h.engine.prepare(); await Promise.resolve(); h.pair.to = 'JAPANESE'; resolve(true); await prepared;
    assert.equal(h.engine.isReady(), false);
});

test('rejected readiness and cancelled translation do not invoke cloud or native translation', async () => {
    const h = engineFixture(async () => { throw new Error('native unavailable'); });
    await h.engine.prepare(); assert.equal(h.engine.isReady(), false);
    const abort = new AbortController(); abort.abort();
    await assert.rejects(h.engine.translate({ text: 'hello', from: 'EN', to: 'ZH', signal: abort.signal }), /cancelled/);
});
