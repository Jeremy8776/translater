import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

/** The bridge is optional: the web build and older installed APKs do not have it. */
function fixture({ os = 'android', bridge = undefined } = {}) {
    const load = sourceLoader({ 'react-native': { Platform: { OS: os }, NativeModules: bridge ? { ScreenAwake: bridge } : {} } });
    return load('src/services/screenAwake.ts').ScreenAwake;
}

test('holding and releasing the display reaches the native window flag', async () => {
    const calls = [];
    const awake = fixture({ bridge: { setAwake: async value => { calls.push(value); return true; } } });
    assert.equal(awake.available(), true);
    assert.equal(await awake.set(true), true);
    assert.equal(await awake.set(false), true);
    assert.deepEqual(calls, [true, false]);
});

test('a window that refused the flag is reported, not assumed held', async () => {
    // Native reads the flag back off the window rather than trusting addFlags, because a session
    // whose display sleeps is a session that ends, and nothing else on the phone would say so.
    const awake = fixture({ bridge: { setAwake: async () => false } });
    assert.equal(await awake.set(true), false);
});

test('a build without the bridge keeps listening but admits the display is not held', async () => {
    // The ordinary way this happens: a new native module needs a real rebuild, so a JS-only
    // reload leaves the app looking identical while the screen sleeps as it always did.
    const awake = fixture();
    assert.equal(awake.available(), false);
    assert.equal(await awake.set(true), false);
});

test('the display is never held on the web', async () => {
    let called = false;
    const awake = fixture({ os: 'web', bridge: { setAwake: async () => { called = true; } } });
    assert.equal(awake.available(), false);
    assert.equal(await awake.set(true), false);
    assert.equal(called, false);
});

test('a refused window flag does not stop a conversation from starting', async () => {
    // Losing the display timeout is a worse session; losing recognition is no session at all.
    const awake = fixture({ bridge: { setAwake: async () => { throw new Error('no activity'); } } });
    assert.equal(await awake.set(true), false);
});
