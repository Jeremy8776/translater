import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

/** The engine module over a fake native translator that records load calls. */
function engine(native, os = 'android') {
    const calls = [];
    const module = native === undefined ? undefined : {
        translate: async () => '', ready: async () => true,
        load: async () => { calls.push('load'); if (native === 'fails') throw new Error('no model'); return true; },
    };
    const load = sourceLoader({ 'react-native': { NativeModules: { LlmTranslator: module }, Platform: { OS: os } } });
    return { warmLlm: load('src/services/engines/llmEngine.ts').warmLlm, calls };
}

test('the translation model is loaded ahead of use only for the pairs it translates', async () => {
    const h = engine('works');
    await h.warmLlm('ENGLISH', 'CHINESE');
    await h.warmLlm('CHINESE', 'ENGLISH');
    await h.warmLlm('ENGLISH', 'JAPANESE');
    assert.deepEqual(h.calls, ['load', 'load'], 'English and Chinese in either direction, never another pair');
});

test('warming never throws: a failed load, a phone without the runtime, or another platform leave the first translation to load it', async () => {
    const failing = engine('fails');
    await failing.warmLlm('ENGLISH', 'CHINESE');
    assert.deepEqual(failing.calls, ['load']);
    await engine(undefined).warmLlm('ENGLISH', 'CHINESE');
    const web = engine('works', 'web');
    await web.warmLlm('ENGLISH', 'CHINESE');
    assert.deepEqual(web.calls, []);
});
