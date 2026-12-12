import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

/** Take turns speaks on the conversation's native path, and on the system engine only when that cannot. */
function catalogue({ native = true, nativeFails = false, installed = ['en-US'], neural = [] } = {}) {
    const calls = [];
    let release;
    const OfflineSpeech = native ? {
        check: async locale => installed.includes(locale) ? 'a-local-voice' : null,
        neuralVoices: async () => neural,
        speak: async () => null,
        speakTo: (text, locale, destination, rate, voices, cloud) => {
            calls.push({ engine: 'native', text, locale, destination, voices: [...voices], cloud });
            if (nativeFails) return Promise.reject(new Error('MISSING_VOICE'));
            return new Promise(resolve => { release = () => resolve('speaker'); });
        },
        stop: async () => { calls.push({ engine: 'native', stopped: true }); release?.(); },
        voices: async () => [{ id: 'en-gb-x-rjs-local', network: false }, { id: 'en-gb-x-rjs-network', network: true }],
    } : undefined;
    const load = sourceLoader({
        'react-native': { Platform: { OS: 'android' }, NativeModules: { OfflineSpeech } },
        'expo-speech': {
            getAvailableVoicesAsync: async () => [{ identifier: 'en-gb-x-rjs-local', language: 'en-GB' }],
            speak: (text, options) => { calls.push({ engine: 'system', text, voice: options.voice }); options.onDone(); },
            stop: async () => { calls.push({ engine: 'system', stopped: true }); },
            maxSpeechInputLength: 4000,
        },
    });
    return { ...load('src/services/voiceCatalogue.ts'), calls, finish: () => release?.() };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('take turns speaks as the chosen speaker on the native path, with the cloud switch honoured', async () => {
    const { speakTurn, calls, finish } = catalogue();
    const speaking = speakTurn('Hello there', 'EN', 'en-gb-x-rjs', true);
    await settle(); finish(); await speaking;
    assert.equal(calls.length, 1);
    assert.equal(calls[0].engine, 'native');
    assert.equal(calls[0].destination, 'earbuds', 'headphones when connected, otherwise the speaker');
    assert.deepEqual(calls[0].voices.slice(0, 2), ['en-gb-x-rjs-network', 'en-gb-x-rjs-local']);
    assert.equal(calls[0].cloud, true);
});

test('with the cloud switch off, take turns never asks for a cloud voice', async () => {
    const { speakTurn, calls, finish } = catalogue();
    const speaking = speakTurn('Hello there', 'EN', 'en-gb-x-rjs', false);
    await settle(); finish(); await speaking;
    assert.ok(calls[0].voices.every(id => !/network/.test(id)));
    assert.equal(calls[0].cloud, false);
});

test('when the native path cannot speak, the system engine does, with the phone copy of the speaker', async () => {
    const { speakTurn, calls } = catalogue({ nativeFails: true });
    await speakTurn('Hello there', 'EN', 'en-gb-x-rjs', true);
    const system = calls.find(call => call.engine === 'system');
    assert.equal(system.voice, 'en-gb-x-rjs-local', 'never the cloud copy: this engine cannot check the network');
});

test('without the native bridge the system engine speaks', async () => {
    const { speakTurn, calls } = catalogue({ native: false });
    await speakTurn('Hello there', 'EN', '', false);
    assert.deepEqual(calls.map(call => call.engine), ['system']);
    assert.equal(calls[0].voice, undefined, 'automatic leaves the voice to the phone');
});

test('stopping take turns stops native speech only while take turns is the one speaking', async () => {
    const idle = catalogue();
    await idle.stopTurnSpeech();
    assert.ok(!idle.calls.some(call => call.engine === 'native'), 'a conversation speaking on the same bridge is left alone');

    const busy = catalogue();
    const speaking = busy.speakTurn('Hello there', 'EN', '', false);
    await settle();
    await busy.stopTurnSpeech();
    await speaking;
    assert.ok(busy.calls.some(call => call.engine === 'native' && call.stopped));
});

test('a language with no voice on the phone says so, once the cloud cannot cover for it', async () => {
    const { unspokenNotice } = catalogue();
    assert.equal(await unspokenNotice('EN', false), '');
    assert.match(await unspokenNotice('FR', false), /^No French voice is installed on this phone/);
    assert.equal(await unspokenNotice('FR', true), '', 'the cloud switch may still speak it');
});

test('an app neural voice counts as a voice, and a build without the bridge is not judged', async () => {
    assert.equal(await catalogue({ installed: [], neural: ['zh-neural-xiaolin'] }).unspokenNotice('ZH', false), '');
    assert.match(await catalogue({ installed: [], neural: ['zh-neural-xiaolin'] }).unspokenNotice('KO', false), /Korean/);
    assert.equal(await catalogue({ native: false }).unspokenNotice('FR', false), '');
});
