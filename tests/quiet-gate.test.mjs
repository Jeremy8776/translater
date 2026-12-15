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

test('with a settle, a pause between two sentences is not a gap', async () => {
    // Speaker mode, S24 15/12/2026: the detector reports quiet 0.3 s into a sentence break; playing there
    // masked the next sentence. Speech resumes 400 ms into the quiet, so the line must still wait.
    const c = clock();
    let quietAt = 0;
    const speaking = () => {
        const t = c.now();
        const talking = t < 1000 || (t >= 1400 && t < 3000);
        if (!talking && quietAt < (t < 1400 ? 1000 : 3000)) quietAt = t < 1400 ? 1000 : 3000;
        return talking;
    };
    const waited = await waitForQuiet(speaking, { maxWaitMs: 8000, pollMs: 100, settleMs: 700, quietSince: () => quietAt, now: c.now, sleep: c.sleep });
    assert.equal(waited, 3700, 'plays 700 ms after the last sentence, not in the 400 ms break');
});

test('with a settle, a room already quiet long enough plays at once', async () => {
    const c = clock();
    c.advance(5000);
    assert.equal(await waitForQuiet(() => false, { maxWaitMs: 4000, settleMs: 700, quietSince: () => 1000, now: c.now, sleep: c.sleep }), 0);
});

test('with a settle, a monologue still plays at the limit', async () => {
    const c = clock();
    const waited = await waitForQuiet(() => true, { maxWaitMs: 4000, pollMs: 100, settleMs: 700, quietSince: () => 0, now: c.now, sleep: c.sleep });
    assert.equal(waited, 4000);
});
