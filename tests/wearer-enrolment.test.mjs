import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

/** A recogniser whose events the test fires by hand; no microphone, model or audio. */
function fixture({ started = true } = {}) {
    const { enrolWearer, CANCELLED } = sourceLoader()('src/services/wearerEnrolment.ts');
    let callbacks, stops = 0;
    const args = [];
    const recogniser = {
        start: async (...given) => { args.push(given); callbacks = given[1]; return started; },
        stop: async () => { stops++; },
    };
    return { enrolWearer, CANCELLED, recogniser, args, fire: () => callbacks, stops: () => stops };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('four sentences in one voice become a saved-ready voiceprint, and listening stops', async () => {
    const f = fixture();
    const progress = [];
    const enrolling = f.enrolWearer(f.recogniser, { onProgress: count => progress.push(count), now: () => 42 });
    await tick();
    for (const sample of [[1, 0.1, 0], [1, 0.12, 0], [1, 0.08, 0], [1, 0.1, 0.02]]) f.fire().speaker({ segmentId: 1, embedding: sample });
    const profile = await enrolling;
    assert.equal(profile.samples, 4);
    assert.equal(profile.createdAt, 42);
    assert.deepEqual(progress, [1, 2, 3, 4]);
    assert.equal(f.stops(), 1);
    assert.equal(f.args[0][3], false, 'enrolment never records audio');
    assert.ok(f.args[0][0] > 0, 'a bounded run cannot be left listening');
});

test('a run that ends short refuses to build a profile from too little', async () => {
    const f = fixture();
    const enrolling = f.enrolWearer(f.recogniser);
    await tick();
    f.fire().speaker({ segmentId: 1, embedding: [1, 0, 0] });
    f.fire().end();
    await assert.rejects(enrolling, /Only 1 of 4/);
    assert.equal(f.stops(), 1);
});

test('two different voices are refused rather than averaged', async () => {
    const f = fixture();
    const enrolling = f.enrolWearer(f.recogniser, { sentences: 2 });
    await tick();
    f.fire().speaker({ segmentId: 1, embedding: [1, 0, 0] });
    f.fire().speaker({ segmentId: 2, embedding: [0, 0, 1] });
    await assert.rejects(enrolling, /same voice/);
});

test('cancelling stops listening and is not reported as a failure to show', async () => {
    const f = fixture();
    const controller = new AbortController();
    const enrolling = f.enrolWearer(f.recogniser, { signal: controller.signal });
    await tick();
    controller.abort();
    await assert.rejects(enrolling, new RegExp(f.CANCELLED));
    assert.equal(f.stops(), 1);
});

test('a start that is refused, or a microphone error, rejects with the reason', async () => {
    const refused = fixture({ started: false });
    await assert.rejects(refused.enrolWearer(refused.recogniser), /did not start/);
    const f = fixture();
    const enrolling = f.enrolWearer(f.recogniser);
    await tick();
    f.fire().end('The microphone is returning silence.');
    await assert.rejects(enrolling, /returning silence/);
});
