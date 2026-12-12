import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

/** Fake native boundaries to verify permission races and cleanup without opening a microphone. */
function fixture(permission, granted = false, overrides = {}) {
    const listeners = new Map();
    let starts = 0;
    const bridge = { start: async () => { starts++; }, stop: async () => {}, inventory: async () => ({ inputs: [], unprocessed: false }), ...overrides };
    class Events {
        addListener(name, callback) {
            listeners.set(name, callback);
            return { remove: () => listeners.delete(name) };
        }
    }
    let requested = 0;
    const load = sourceLoader({
        'expo-av': { Audio: { getPermissionsAsync: async () => ({ granted }), requestPermissionsAsync: (...args) => { requested++; return permission(...args); } } },
        'react-native': { Platform: { OS: 'android' }, AppState: { currentState: 'active' }, NativeModules: { TranslatorAudioProbe: bridge }, NativeEventEmitter: Events },
    });
    const { AudioProbeService } = load('src/services/audioProbeService.ts');
    return { service: new AudioProbeService(), listeners, starts: () => starts, requested: () => requested,
        permissions: load('src/services/permissionService.ts') };
}

/** Android opens its permission activity even for a granted permission, pausing the app long
 *  enough for the probe's own app-state guard to cancel the run. A grant must skip that path. */
test('an existing grant never opens the permission dialog that would pause the app', async () => {
    const f = fixture(async () => ({ granted: true }), true);
    assert.equal(await f.service.start(0, 'speech', () => {}, () => {}), true);
    assert.equal(f.requested(), 0);
    assert.equal(f.starts(), 1);
});

test('stereo format reaches the native experiment without opening the legacy mono path', async () => {
    const calls = [];
    const f = fixture(async () => ({ granted: true }), true, { startFormat: async (...args) => calls.push(args) });
    assert.equal(await f.service.start(42, 'standard', () => {}, () => {}, { sampleRate: 32000, channels: 2 }), true);
    assert.deepEqual(calls, [[42, 'standard', 32000, 2]]);
    assert.equal(f.starts(), 0);
    await f.service.stop();
});

test('older installed builds refuse stereo instead of silently measuring mono', async () => {
    const f = fixture(async () => ({ granted: true }));
    await assert.rejects(f.service.start(0, 'standard', () => {}, () => {}, { sampleRate: 32000, channels: 2 }), /updated Android build/);
    assert.equal(f.starts(), 0); assert.equal(f.requested(), 0);
});

test('invalid capture formats are rejected before microphone permission', async () => {
    const f = fixture(async () => ({ granted: true }));
    await assert.rejects(f.service.start(0, 'standard', () => {}, () => {}, { sampleRate: 48000, channels: 8 }), /supported test formats/);
    assert.equal(f.requested(), 0);
});

test('a genuine permission request is announced so app-state guards ignore the pause', async () => {
    let grant;
    const f = fixture(() => new Promise(resolve => { grant = resolve; }));
    assert.equal(f.permissions.isRequestingPermission(), false);
    const starting = f.service.start(0, 'speech', () => {}, () => {});
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(f.permissions.isRequestingPermission(), true);
    grant({ granted: true });
    await starting;
    assert.equal(f.permissions.isRequestingPermission(), false);
});

test('closing the probe while permission is pending never starts capture', async () => {
    let grant;
    const f = fixture(() => new Promise(resolve => { grant = resolve; }));
    const starting = f.service.start(0, 'speech', () => {}, () => {});
    await new Promise(resolve => setTimeout(resolve, 0));
    await f.service.stop();
    grant({ granted: true });
    assert.equal(await starting, false);
    assert.equal(f.starts(), 0);
    assert.equal(f.listeners.size, 0);
});

test('denied microphone permission rejects before native capture', async () => {
    const f = fixture(async () => ({ granted: false }));
    await assert.rejects(f.service.start(0, 'speech', () => {}, () => {}), /Allow microphone/);
    assert.equal(f.starts(), 0);
});

test('stopping removes native event listeners and suppresses already queued measurements', async () => {
    const f = fixture(async () => ({ granted: true }));
    let updates = 0;
    await f.service.start(0, 'speech', () => { updates++; }, () => {});
    const callback = f.listeners.get('audioProbeLevel');
    callback({ db: -20 });
    assert.equal(updates, 1);
    await f.service.stop();
    callback({ db: -10 });
    assert.equal(updates, 1);
    assert.equal(f.listeners.size, 0);
});
