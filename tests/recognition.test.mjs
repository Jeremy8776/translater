import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const callbacks = () => ({ text: () => {}, metrics: () => {}, end: () => {} });

/** Fakes exercise permission, model-load and native event races without real recording. */
function fixture({ permission = async () => true, nativeStart = async () => true, extra = {} } = {}) {
    const listeners = new Map();
    const starts = [];
    let stopped = 0, notified = 0;
    const bridge = {
        ...extra,
        start: async (...args) => { starts.push(args); return nativeStart(...args); },
        stop: async () => { stopped++; }, ready: async () => true,
    };
    class Events {
        addListener(name, callback) { listeners.set(name, callback); return { remove: () => listeners.delete(name) }; }
    }
    const load = sourceLoader({
        './permissionService': { ensureMicrophonePermission: permission, ensureNotificationPermission: async () => { notified++; } },
        'react-native': { Platform: { OS: 'android' }, NativeModules: { SherpaRecognizer: bridge }, NativeEventEmitter: Events },
    });
    return { service: new (load('src/services/recognitionService.ts').RecognitionService)(), listeners, starts, stopped: () => stopped, notified: () => notified };
}

test('closing during recognition permission prevents a later native start', async () => {
    let grant;
    const f = fixture({ permission: () => new Promise(resolve => { grant = resolve; }) });
    const starting = f.service.start(30, callbacks());
    await tick(); await f.service.stop(); grant(true);
    assert.equal(await starting, false);
    assert.equal(f.starts.length, 0);
    assert.equal(f.listeners.size, 0);
});

test('recognition permission denial never opens the model or microphone', async () => {
    const f = fixture({ permission: async () => false });
    await assert.rejects(f.service.start(30, callbacks()), /Allow microphone/);
    assert.equal(f.starts.length, 0);
});

test('stopping during model loading suppresses stale startup completion', async () => {
    let loaded;
    const f = fixture({ nativeStart: () => new Promise(resolve => { loaded = resolve; }) });
    const starting = f.service.start(30, callbacks());
    await tick(); await f.service.stop(); loaded(true);
    assert.equal(await starting, false);
    assert.equal(f.listeners.size, 0);
});

test('a queued native event from an old recognition session cannot enter a new run', async () => {
    const f = fixture();
    const texts = [];
    const cb = { ...callbacks(), text: value => texts.push(value.text) };
    await f.service.start(30, cb);
    const oldCallback = f.listeners.get('recognitionText');
    const oldId = f.starts[0][0];
    await f.service.stop();
    await f.service.start(30, cb);
    oldCallback({ sessionId: oldId, text: 'stale closure' });
    f.listeners.get('recognitionText')({ sessionId: oldId, text: 'stale event' });
    f.listeners.get('recognitionText')({ sessionId: f.starts[1][0], text: 'current' });
    assert.deepEqual(texts, ['current']);
});

test('native recognition errors finish once and detach all observers', async () => {
    const f = fixture();
    const endings = [];
    await f.service.start(30, { ...callbacks(), end: message => endings.push(message) });
    const error = f.listeners.get('recognitionError');
    const end = f.listeners.get('recognitionStopped');
    const sessionId = f.starts[0][0];
    error({ sessionId, error: 'microphone lost' });
    end({ sessionId });
    assert.deepEqual(endings, ['microphone lost']);
    assert.equal(f.listeners.size, 0);
});

test('a failed model load remains retryable and detaches observers', async () => {
    const f = fixture({ nativeStart: async () => { throw new Error('bad model'); } });
    await assert.rejects(f.service.start(30, callbacks()), /bad model/);
    assert.equal(f.listeners.size, 0);
    assert.ok(f.stopped() >= 2);
});

test('a false native start does not leave listeners waiting forever', async () => {
    const f = fixture({ nativeStart: async () => false });
    assert.equal(await f.service.start(30, callbacks()), false);
    assert.equal(f.listeners.size, 0);
});

test('the listening language and the conversation languages reach native, and default to none', async () => {
    const f = fixture();
    await f.service.start(0, callbacks(), 'speech', false, 'ja', 'ja');
    assert.deepEqual(f.starts[0].slice(4), ['ja', 'ja']);
    await f.service.stop();
    await f.service.start(0, callbacks(), 'speech', false, '', 'en,ko');
    assert.deepEqual(f.starts[1].slice(4), ['', 'en,ko']);
    await f.service.stop();
    await f.service.start(30, callbacks());
    assert.deepEqual(f.starts[2].slice(4), ['', '']);
});

test('the chosen microphone processing reaches native, and an unknown value uses the default speech input', async () => {
    const f = fixture();
    await f.service.start(30, callbacks(), 'call');
    assert.equal(f.starts[0][2], 'call');
    await f.service.stop();
    await f.service.start(30, callbacks(), 'loudest');
    assert.equal(f.starts[1][2], 'speech');
    await f.service.stop();
    await f.service.start(30, callbacks());
    assert.equal(f.starts[2][2], 'speech');
});

test('recording for replay is off unless explicitly requested', async () => {
    const f = fixture();
    await f.service.start(30, callbacks());
    assert.equal(f.starts[0][3], false);
    await f.service.stop();
    await f.service.start(30, callbacks(), 'call', 'yes');
    assert.equal(f.starts[1][3], false);
    await f.service.stop();
    await f.service.start(30, callbacks(), 'call', true);
    assert.equal(f.starts[2][3], true);
});

test('diagnostic duration is bounded before native capture', async () => {
    const f = fixture();
    for (const seconds of [-1, 601, NaN, 1.5]) await assert.rejects(f.service.start(seconds, callbacks()), /ten minutes/);
    assert.equal(f.starts.length, 0);
});

test('a conversation may ask for a run with no duration at all', async () => {
    // Zero reaches native as "until stopped". A bounded run reloaded every model at each renewal,
    // which deafened the phone at a fixed cadence for as long as anyone listened.
    const f = fixture();
    assert.equal(await f.service.start(0, callbacks()), true);
    assert.equal(f.starts[0][1], 0);
});

test('only a conversation on a background-capable build asks to show the listening notification', async () => {
    const f = fixture({ extra: { backgroundCapture: async () => true } });
    await f.service.start(30, callbacks());
    assert.equal(f.notified(), 0, 'a bounded diagnostic never listens in the background');
    await f.service.start(0, callbacks());
    assert.equal(f.notified(), 1);
    assert.equal(await f.service.holdsBackground(), true);
    const old = fixture();
    await old.service.start(0, callbacks());
    assert.equal(old.notified(), 0, 'an older APK has no notification to show');
    assert.equal(await old.service.holdsBackground(), false);
});

test('Stop on the listening notification reaches the owner of the running session only', async () => {
    const f = fixture();
    let requests = 0;
    await f.service.start(0, { ...callbacks(), stopRequested: () => { requests++; } });
    const id = f.starts[0][0];
    f.listeners.get('recognitionStopRequested')({ sessionId: 'recognition-stale' });
    assert.equal(requests, 0);
    f.listeners.get('recognitionStopRequested')({ sessionId: id });
    assert.equal(requests, 1);
});

test('the sentence recogniser is loaded ahead of Start, and a build without that, or a failed load, changes nothing', async () => {
    const asked = [];
    const { RecognitionService } = sourceLoader({
        './permissionService': {}, 'react-native': { Platform: { OS: 'android' }, NativeModules: { SherpaRecognizer: { start() {}, warm: async listen => { asked.push(listen); throw new Error('no model'); } } }, NativeEventEmitter: class {} },
    })('src/services/recognitionService.ts');
    await RecognitionService.warm('zh');
    assert.deepEqual(asked, ['zh'], 'a failed load is swallowed: Start loads the model itself');
    const older = sourceLoader({
        './permissionService': {}, 'react-native': { Platform: { OS: 'android' }, NativeModules: { SherpaRecognizer: { start() {} } }, NativeEventEmitter: class {} },
    })('src/services/recognitionService.ts');
    await older.RecognitionService.warm('zh');
    assert.deepEqual(asked, ['zh'], 'an older build is not asked');
});

test('a start reports how long each step before native capture took, as durations only', async () => {
    const lines = [];
    const f = fixture({ extra: { backgroundCapture: async () => true } });
    assert.equal(await f.service.start(0, { ...callbacks(), report: line => lines.push(line) }), true);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^recognition start: stopping the earlier run \d+ ms, microphone permission \d+ ms, notification permission \d+ ms, native start \d+ ms$/);
});
