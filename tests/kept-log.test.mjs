import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

function fixture({ os = 'android', bridge = undefined } = {}) {
    const load = sourceLoader({ 'react-native': { Platform: { OS: os }, NativeModules: bridge ? { KeptLog: bridge } : {} } });
    return load('src/services/keptLog.ts');
}
const usage = { soundBytes: 19.2e9, soundSeconds: 150000, roomSeconds: 432000, since: new Date(2026, 2, 5, 12).getTime() };

test('the total says how much is saved, since when, and how much more fits', () => {
    const { describeKept } = fixture();
    assert.equal(describeKept(usage), '42 hours saved since 05/03/2026 (19.2 GB). Room for about 120 hours more.');
    assert.equal(describeKept({ ...usage, soundBytes: 0, soundSeconds: 0 }), 'Room for about 120 hours more.');
    assert.match(describeKept({ ...usage, soundSeconds: 5400 }), /^1\.5 hours saved/);
});

test('low storage is said plainly, because sound has stopped being saved', () => {
    assert.match(fixture().describeKept({ ...usage, roomSeconds: 1700 }), /Storage is low, so sound is not being saved/);
});

test('the switch reaches the phone, and a build without it never throws', async () => {
    const calls = [];
    const { KeptLog } = fixture({ bridge: { keep: async on => { calls.push(on); return on; }, usage: async () => { throw new Error('gone'); } } });
    assert.equal(await KeptLog.keep(true), true);
    assert.equal(await KeptLog.keep(false), false);
    assert.deepEqual(calls, [true, false]);
    assert.equal(await KeptLog.summary(), '');
    assert.equal(await fixture().KeptLog.keep(true), false);
    assert.equal(await fixture({ os: 'web' }).KeptLog.summary(), '');
});
