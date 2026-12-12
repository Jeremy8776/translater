import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('language names, provider codes and locales resolve to the same identity', () => {
    const { languageCode } = sourceLoader()('src/config/languages.ts');
    for (const name of ['CHINESE', 'zh-CN', 'ZH-HANS', 'zh']) assert.equal(languageCode(name), 'ZH');
    assert.equal(languageCode('JAPANESE'), 'JA');
    assert.equal(languageCode('EN-GB'), 'EN');
});

test('completed utterances arriving during an active request are preserved in order', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const completed = [];
    const { TranslationQueue } = sourceLoader()('src/services/translationQueue.ts');
    const queue = new TranslationQueue(async item => { if (item === 'first') await gate; completed.push(item); }, assert.fail);
    queue.enqueue('first'); queue.enqueue('second'); queue.enqueue('third');
    assert.deepEqual(completed, []);
    release(); await tick();
    assert.deepEqual(completed, ['first', 'second', 'third']);
});

test('queue cancellation drops pending work and rejects further enqueues', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const started = [];
    const { TranslationQueue } = sourceLoader()('src/services/translationQueue.ts');
    const queue = new TranslationQueue(async item => { started.push(item); await gate; }, assert.fail);
    queue.enqueue(1); queue.enqueue(2); queue.cancel(); queue.enqueue(3);
    release(); await tick();
    assert.deepEqual(started, [1]);
});

test('a failed utterance does not deadlock subsequent translations', async () => {
    const completed = [], errors = [];
    const { TranslationQueue } = sourceLoader()('src/services/translationQueue.ts');
    const queue = new TranslationQueue(async item => { if (item === 1) throw new Error('offline'); completed.push(item); }, error => errors.push(error.message));
    queue.enqueue(1); queue.enqueue(2); await tick();
    assert.deepEqual(errors, ['offline']); assert.deepEqual(completed, [2]);
});







test('device speech promise reflects completion and stop settles callers', async () => {
    const utterances = [];
    const load = sourceLoader({ 'expo-speech': { speak: (text, options) => utterances.push({ text, options }), stop: async () => {}, maxSpeechInputLength: 5000, getAvailableVoicesAsync: async () => [] } });
    const { TTSService } = load('src/services/ttsService.ts');
    let settled = false;
    const pending = TTSService.speak('你好', '', 'ZH').then(() => { settled = true; });
    await tick(); assert.equal(settled, false);
    assert.equal(utterances[0].options.language, 'zh-CN');
    utterances[0].options.onDone(); await pending; assert.equal(settled, true);
    const interrupted = TTSService.speak('another'); await TTSService.stop(); await interrupted;
});

test('missing native recognition and denied permission both reject clearly', async () => {
    const missing = sourceLoader({ 'expo-av': { Audio: {} }, 'react-native': { Platform: { OS: 'web' }, AppState: { currentState: 'active' }, NativeModules: {}, NativeEventEmitter: class {} } });
    await assert.rejects(missing('src/services/sttService.ts').STTService.startListening(), /Android/);
    const denied = sourceLoader({ 'expo-av': { Audio: { getPermissionsAsync: async () => ({ granted: false }), requestPermissionsAsync: async () => ({ granted: false }) } }, 'react-native': { Platform: { OS: 'android' }, AppState: { currentState: 'active' }, NativeModules: { TranslatorSpeech: { startSystemTranscription() {} } }, NativeEventEmitter: class {} } });
    await assert.rejects(denied('src/services/sttService.ts').STTService.startListening(), /Microphone access/);
});

test('stop during a pending permission prompt cannot start the microphone later', async () => {
    let grant;
    const permission = new Promise(resolve => { grant = resolve; });
    let starts = 0;
    const load = sourceLoader({
        'expo-av': { Audio: { getPermissionsAsync: async () => ({ granted: false }), requestPermissionsAsync: () => permission } },
        'react-native': { Platform: { OS: 'android' }, AppState: { currentState: 'active' }, NativeModules: { TranslatorSpeech: { startSystemTranscription() { starts++; }, stopSystemTranscription() {} } }, NativeEventEmitter: class {} },
    });
    const { STTService } = load('src/services/sttService.ts');
    const pending = STTService.startListening();
    await tick(); await STTService.stopListening();
    grant({ granted: true }); await pending;
    assert.equal(starts, 0);
});

/** The recognition path shares the probe's hazard: a granted microphone must reach the
 *  recognizer without an intervening permission activity pausing the app. */
test('granted recognition permission reaches the recognizer without a permission prompt', async () => {
    let starts = 0, requested = 0;
    const load = sourceLoader({
        'expo-av': { Audio: { getPermissionsAsync: async () => ({ granted: true }), requestPermissionsAsync: async () => { requested++; return { granted: true }; } } },
        'react-native': { Platform: { OS: 'android' }, AppState: { currentState: 'active' }, NativeModules: { TranslatorSpeech: { startSystemTranscription() { starts++; }, stopSystemTranscription() {} } }, NativeEventEmitter: class { addListener() { return { remove() {} }; } } },
    });
    await load('src/services/sttService.ts').STTService.startListening(undefined, undefined, undefined, 'ENGLISH');
    assert.equal(requested, 0);
    assert.equal(starts, 1);
});

test('a user who leaves during the permission dialog does not return to an open microphone', async () => {
    const state = { currentState: 'active' };
    const load = sourceLoader({
        'expo-av': { Audio: { getPermissionsAsync: async () => ({ granted: false }), requestPermissionsAsync: async () => { state.currentState = 'background'; return { granted: true }; } } },
        'react-native': { Platform: { OS: 'android' }, AppState: state, NativeModules: { TranslatorSpeech: { startSystemTranscription() {}, stopSystemTranscription() {} } }, NativeEventEmitter: class {} },
    });
    await assert.rejects(load('src/services/sttService.ts').STTService.startListening(), /Microphone access/);
});



test('the silence window is clamped into what the native module accepts', () => {
    const { clampSilenceWindow, DEFAULT_SILENCE_WINDOW_MS, MIN_SILENCE_WINDOW_MS, MAX_SILENCE_WINDOW_MS } =
        sourceLoader({
            'expo-av': { Audio: {} },
            'react-native': { Platform: { OS: 'android' }, AppState: { currentState: 'active' }, NativeModules: {}, NativeEventEmitter: class {} },
        })('src/services/sttService.ts');
    assert.equal(clampSilenceWindow(60000), 60000);
    assert.equal(clampSilenceWindow(1), MIN_SILENCE_WINDOW_MS);
    assert.equal(clampSilenceWindow(9e9), MAX_SILENCE_WINDOW_MS);
    assert.equal(clampSilenceWindow(Number.NaN), DEFAULT_SILENCE_WINDOW_MS);
});

/** Build an STT harness whose emitter we can drive, capturing what native was told. */
function sttHarness() {
    const listeners = new Map();
    const calls = [];
    class Events { addListener(name, callback) { listeners.set(name, callback); return { remove: () => listeners.delete(name) }; } }
    const load = sourceLoader({
        'expo-av': { Audio: { getPermissionsAsync: async () => ({ granted: true }), requestPermissionsAsync: async () => ({ granted: true }) } },
        'react-native': {
            Platform: { OS: 'android' }, AppState: { currentState: 'active' }, NativeEventEmitter: Events,
            NativeModules: { TranslatorSpeech: {
                startSystemTranscription(locale, window) { calls.push({ locale, window }); },
                stopSystemTranscription() {},
            } },
        },
    });
    return { STTService: load('src/services/sttService.ts').STTService, listeners, calls };
}

test('the configured pause length reaches the native recognizer', async () => {
    const h = sttHarness();
    await h.STTService.startListening(undefined, undefined, undefined, 'ENGLISH', { silenceWindowMs: 120000 });
    assert.equal(h.calls[0].window, 120000);
});

test('an out-of-range pause length is clamped before it reaches native', async () => {
    const h = sttHarness();
    await h.STTService.startListening(undefined, undefined, undefined, 'ENGLISH', { silenceWindowMs: 1 });
    assert.equal(h.calls[0].window, 5000);
});

test('a pause that outlasts the window ends the turn without raising an error', async () => {
    const h = sttHarness();
    const errors = [];
    const timeouts = [];
    await h.STTService.startListening(undefined, undefined, error => errors.push(error), 'ENGLISH', {
        silenceWindowMs: 60000, onSilenceTimeout: silentFor => timeouts.push(silentFor),
    });
    h.listeners.get('onSpeechSilenceTimeout')({ silentForMs: 61000, exhausted: true });
    assert.deepEqual(timeouts, [61000], 'the turn ended through the completion path');
    assert.deepEqual(errors, [], 'a natural pause is never reported as a fault');
});

test('a recognizer that keeps restarting is reported as a fault, not a pause', async () => {
    const h = sttHarness();
    const errors = [];
    const timeouts = [];
    await h.STTService.startListening(undefined, undefined, error => errors.push(error.message), 'ENGLISH', {
        silenceWindowMs: 60000, onSilenceTimeout: silentFor => timeouts.push(silentFor),
    });
    h.listeners.get('onSpeechSilenceTimeout')({ silentForMs: 300, exhausted: false });
    assert.deepEqual(timeouts, []);
    assert.match(errors[0], /kept restarting/i);
});

test('the speech engine is bound once and reused, not rebound per utterance', async () => {
    let bindings = 0;
    const utterances = [];
    const load = sourceLoader({ 'expo-speech': {
        speak: (text, options) => utterances.push({ text, options }), stop: async () => {}, maxSpeechInputLength: 5000,
        getAvailableVoicesAsync: async () => { bindings++; return []; },
    } });
    const { TTSService } = load('src/services/ttsService.ts');
    const first = TTSService.speak('one'); await tick(); utterances[0].options.onDone(); await first;
    const second = TTSService.speak('two'); await tick(); utterances[1].options.onDone(); await second;
    assert.equal(bindings, 1, 'binding is cached across turns');
});

test('a failed engine binding still lets playback report its own error', async () => {
    const utterances = [];
    const load = sourceLoader({ 'expo-speech': {
        speak: (text, options) => utterances.push({ text, options }), stop: async () => {}, maxSpeechInputLength: 5000,
        getAvailableVoicesAsync: async () => { throw new Error('no engine'); },
    } });
    const { TTSService } = load('src/services/ttsService.ts');
    const pending = TTSService.speak('hello'); await tick();
    assert.equal(utterances.length, 1, 'a warm-up failure must not block the attempt');
    utterances[0].options.onDone(); await pending;
});
