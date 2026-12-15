import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { waitForQuiet } = sourceLoader()('src/services/quietGate.ts');

function clock() {
    let time = 0;
    return { now: () => time, sleep: async ms => { time += ms; }, advance: ms => { time += ms; } };
}

test('translated audio plays at once when nobody is talking', async () => {
    const c = clock();
    assert.equal(await waitForQuiet(() => false, { maxWaitMs: 4000, now: c.now, sleep: c.sleep }), 0);
});

test('translated audio waits for the speaker to pause', async () => {
    const c = clock();
    const waited = await waitForQuiet(() => c.now() < 1200, { maxWaitMs: 4000, pollMs: 100, now: c.now, sleep: c.sleep });
    assert.equal(waited, 1200, 'plays at the first gap');
});

test('a long monologue still gets its translation after the limit', async () => {
    const c = clock();
    const waited = await waitForQuiet(() => true, { maxWaitMs: 4000, pollMs: 100, now: c.now, sleep: c.sleep });
    assert.equal(waited, 4000);
});
