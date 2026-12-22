import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

/** Native engine outcomes are explicit; these tests never play or upload speech. */
function fixture(overrides = {}, platform = 'android') {
    const calls = [];
    const native = {
        check: async locale => { calls.push(['check', locale]); return locale + '-local'; },
        speak: async (text, locale) => { calls.push(['speak', text, locale]); },
        stop: async () => { calls.push(['stop']); },
        ...overrides,
    };
    const load = sourceLoader({ 'react-native': { Platform: { OS: platform }, NativeModules: { OfflineSpeech: native } } });
    return { service: load('src/services/offlineSpeechService.ts').OfflineSpeechService, calls };
}

test('offline preparation checks both output languages without speaking or downloading', async () => {
    const { service, calls } = fixture();
    await service.prepare(['ENGLISH', 'CHINESE', 'ENGLISH']);
    assert.deepEqual(calls, [['check', 'en-US'], ['check', 'zh-CN']]);
});

test('a missing local voice refuses preparation even when another language is ready', async () => {
    const { service } = fixture({ check: async locale => locale === 'zh-CN' ? null : 'english-local' });
    await assert.rejects(service.prepare(['ENGLISH', 'CHINESE']), /Install offline voices for Chinese/);
});

test('unsupported platforms cannot claim offline playback', async () => {
    const { service, calls } = fixture({}, 'web');
    assert.equal(service.available(), false);
    await assert.rejects(service.prepare(['CHINESE']), /updated Android build/);
    assert.deepEqual(calls, []);
});

test('local playback uses the requested locale and never another speech provider', async () => {
    const { service, calls } = fixture();
    await service.speak('你好', 'CHINESE');
    assert.deepEqual(calls, [['speak', '你好', 'zh-CN']]);
});

test('Stop before dispatch prevents a queued utterance from starting', async () => {
    const { service, calls } = fixture();
    const speech = service.speak('cancel me', 'ENGLISH');
    await service.stop(); await speech;
    assert.deepEqual(calls, [['stop']]);
});

test('Stop settles a missing native callback and late failure cannot poison the new session', async () => {
    let fail;
    const { service, calls } = fixture({ speak: () => new Promise((_, reject) => { fail = reject; }) });
    const speech = service.speak('old', 'ENGLISH');
    await Promise.resolve();
    await service.stop(); await speech;
    fail(new Error('late native error'));
    await Promise.resolve();
    assert.deepEqual(calls, [['stop']]);
});

test('native playback failure stays visible without exposing engine details', async () => {
    const { service } = fixture({ speak: async () => { throw new Error('sensitive engine detail'); } });
    await assert.rejects(service.speak('hello', 'ENGLISH'), error => {
        assert.match(error.message, /translated text is still available/);
        assert.doesNotMatch(error.message, /sensitive/);
        return true;
    });
});

test('a missing voice prevents opening capture and reports an actionable setup error', async () => {
    const load = sourceLoader({ 'react-native': { Platform: { OS: 'android' }, NativeModules: {
        OfflineSpeech: { check: async () => null, speak: async () => {}, stop: async () => {} },
    } } });
    const speech = load('src/services/offlineSpeechService.ts').OfflineSpeechService;
    const { ConversationCapture } = load('src/services/conversationCapture.ts');
    let captures = 0;
    const errors = [];
    const capture = new ConversationCapture({
        capture: { start: async () => { captures++; return true; }, stop: async () => {} },
        createSession: async () => { await speech.prepare(['ENGLISH', 'CHINESE']); return { stop() {}, observe() {} }; },
        stopOutput: () => speech.stop(), onListening() {}, onMetrics() {}, onError: message => errors.push(message),
    });
    await capture.start();
    assert.equal(captures, 0);
    assert.match(errors[0], /offline voices for English and Chinese/);
});

test('warming passes the chosen voices to native once and never fails a conversation start', async () => {
    const { service, calls } = fixture({ warm: async voices => { calls.push(['warm', [...voices]]); throw new Error('model missing'); } });
    await service.warm(['en-neural-lena', 'cmn-cn-x-ccd']);
    await service.warm([]);
    assert.deepEqual(calls, [['warm', ['en-neural-lena', 'cmn-cn-x-ccd']]]);
});

test('neural voices are listed only by a build that has them', async () => {
    assert.deepEqual([...await fixture().service.neuralVoices()], [], 'an older build offers none');
    const { service } = fixture({ neuralVoices: async () => ['en-neural-lena', 7, 'zh-neural-chaowen'] });
    assert.deepEqual([...await service.neuralVoices()], ['en-neural-lena', 'zh-neural-chaowen']);
    await fixture().service.warm(['en-neural-lena']);
});

test('playback can be held and let go, and an older build without it is left alone', async () => {
    const held = [];
    await fixture({ holdPlayback: async value => { held.push(value); } }).service.holdPlayback('headphones');
    assert.deepEqual(held, ['headphones']);
    await fixture().service.holdPlayback('headphones');
});
