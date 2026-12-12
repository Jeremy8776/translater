import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

/** Fake bridge: progress events, native rejections and cancellation without any download. */
function fixture({ install = async () => true, present = true } = {}) {
    const listeners = new Map();
    let cancels = 0;
    const bridge = { install: (...args) => install(listeners, ...args), cancel: async () => { cancels++; } };
    class Events {
        addListener(name, callback) { listeners.set(name, callback); return { remove: () => listeners.delete(name) }; }
    }
    const load = sourceLoader({
        'react-native': { Platform: { OS: 'android' }, NativeModules: present ? { RecognitionInstaller: bridge } : {}, NativeEventEmitter: Events },
    });
    return { Service: load('src/services/recognitionInstallService.ts').RecognitionInstallService, listeners, cancels: () => cancels };
}

const rejection = code => Object.assign(new Error('native detail that should stay hidden'), { code });

test('install forwards progress, detaches its listener and notifies a mounted conversation', async () => {
    const f = fixture({ install: async listeners => {
        listeners.get('recognitionInstallProgress')({ done: 50, total: 200 });
        listeners.get('recognitionInstallProgress')({ done: 200, total: 200 });
        return true;
    } });
    const progress = [];
    let notified = 0;
    const unsubscribe = f.Service.onInstalled(() => notified++);
    assert.equal(await f.Service.install(value => progress.push(value.done)), true);
    assert.deepEqual(progress, [50, 200]);
    assert.equal(f.listeners.size, 0);
    assert.equal(notified, 1);
    unsubscribe();
    await f.Service.install(() => {});
    assert.equal(notified, 1);
});

test('native failure codes become guidance without leaking native messages', async () => {
    for (const [code, pattern] of [['NETWORK', /continues from where it stopped/], ['STORAGE', /free space/], ['CORRUPT', /integrity check/], ['BUSY', /still downloading/], ['INSTALL', /could not be installed/], [undefined, /could not be installed/]]) {
        const f = fixture({ install: async () => { throw rejection(code); } });
        let notified = 0;
        f.Service.onInstalled(() => notified++);
        await assert.rejects(f.Service.install(() => {}), error => pattern.test(error.message) && !/native detail/.test(error.message));
        assert.equal(f.listeners.size, 0);
        assert.equal(notified, 0);
    }
});

test('a cancelled install resolves false and does not announce installed files', async () => {
    const f = fixture({ install: async () => false });
    let notified = 0;
    f.Service.onInstalled(() => notified++);
    assert.equal(await f.Service.install(() => {}), false);
    await f.Service.cancel();
    assert.equal(notified, 0);
    assert.equal(f.cancels(), 1);
});

test('the chosen pack reaches native, defaulting to the base recogniser', async () => {
    const packs = [];
    const f = fixture({ install: async (listeners, pack) => { packs.push(pack); return true; } });
    await f.Service.install(() => {});
    await f.Service.install(() => {}, 'sentence');
    await f.Service.install(() => {}, 'listen');
    await f.Service.install(() => {}, 'voice');
    assert.deepEqual(packs, ['base', 'sentence', 'listen', 'voice']);
});

test('an older build without the installer refuses before touching native code', async () => {
    const f = fixture({ present: false });
    assert.equal(f.Service.available(), false);
    await assert.rejects(f.Service.install(() => {}), /updated Android build/);
    await f.Service.cancel();
});
