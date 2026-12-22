import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

/** Controllable native runs let renewal and Stop races be reproduced without recording. */
function harness(overrides = {}) {
    const runs = [], observations = [], errors = [], states = [], awake = [];
    let builds = 0, sessionStops = 0, captureStops = 0;
    const session = { observe: value => observations.push(value.text), stop: () => { sessionStops++; } };
    const { ConversationCapture } = sourceLoader()('src/services/conversationCapture.ts');
    const controller = new ConversationCapture({
        capture: {
            start: async (seconds, callbacks) => { runs.push(callbacks); return overrides.start ? overrides.start(seconds, callbacks) : true; },
            stop: async () => { captureStops++; },
        },
        createSession: async () => { builds++; return overrides.create ? overrides.create(session) : session; },
        stopOutput: async () => {}, onListening: value => states.push(value),
        onError: error => errors.push(error), onMetrics: () => {},
        keepAwake: value => awake.push(value),
    });
    return { controller, runs, observations, errors, states, awake, builds: () => builds, sessionStops: () => sessionStops, captureStops: () => captureStops };
}

test('live hypotheses reach the screen for the current run only', async () => {
    const heard = [];
    const runs = [];
    const { ConversationCapture } = sourceLoader()('src/services/conversationCapture.ts');
    const controller = new ConversationCapture({
        capture: { start: async (seconds, callbacks) => { runs.push(callbacks); return true; }, stop: async () => {} },
        createSession: async () => ({ observe() {}, stop() {} }),
        stopOutput: async () => {}, onListening() {}, onError() {}, onMetrics() {},
        onHypothesis: value => heard.push(value.text),
    });
    await controller.start();
    runs[0].text({ text: 'can you hear', isFinal: false, at: 1 });
    await controller.stop();
    runs[0].text({ text: 'stale', isFinal: false, at: 2 });
    assert.deepEqual(heard, ['can you hear']);
});

test('capture renewal preserves one conversation and ignores callbacks from the old run', async () => {
    const h = harness(); await h.controller.start();
    h.runs[0].text({ text: 'first' }); h.runs[0].end(); await tick();
    assert.equal(h.runs.length, 2); assert.equal(h.builds(), 1);
    h.runs[0].text({ text: 'stale' }); h.runs[1].text({ text: 'second' });
    assert.deepEqual(h.observations, ['first', 'second']);
    await h.controller.stop(); assert.equal(h.sessionStops(), 1);
});

test('Stop during engine preparation cannot later open the microphone', async () => {
    let release;
    const h = harness({ create: session => new Promise(resolve => { release = () => resolve(session); }) });
    const start = h.controller.start(); await tick(); await h.controller.stop(); release(); await start;
    assert.equal(h.runs.length, 0); assert.equal(h.sessionStops(), 1);
});

test('a late initial-start result cannot stop a new conversation', async () => {
    let release, calls = 0;
    const h = harness({ start: () => ++calls === 1 ? new Promise(resolve => { release = resolve; }) : true });
    const initial = h.controller.start(); await tick(); await h.controller.stop(); await h.controller.start();
    release(false); await initial;
    assert.equal(h.states.at(-1), true); assert.equal(h.sessionStops(), 1);
    h.runs[1].text({ text: 'new session' }); assert.deepEqual(h.observations, ['new session']);
});

test('renewal failure surfaces an error and closes its existing conversation', async () => {
    let calls = 0;
    const h = harness({ start: async () => { if (++calls === 2) throw new Error('route lost'); return true; } });
    await h.controller.start(); h.runs[0].end(); await tick();
    assert.deepEqual(h.errors, ['route lost']); assert.equal(h.states.at(-1), false);
    assert.equal(h.sessionStops(), 1);
});

test('duplicate start actions do not create competing native sessions', async () => {
    const h = harness(); await Promise.all([h.controller.start(), h.controller.start()]);
    assert.equal(h.builds(), 1); assert.equal(h.runs.length, 1);
});

test('a native failure cannot restart capture as though the duration elapsed', async () => {
    const h = harness(); await h.controller.start(); h.runs[0].end('microphone lost'); await tick();
    h.runs[0].end(); await tick(); assert.equal(h.runs.length, 1);
    assert.deepEqual(h.errors, ['microphone lost']);
});

test('capture asks for an unbounded native run rather than one renewed on a timer', async () => {
    const seconds = [];
    const { ConversationCapture } = sourceLoader()('src/services/conversationCapture.ts');
    const controller = new ConversationCapture({
        capture: { start: async value => { seconds.push(value); return true; }, stop: async () => {} },
        createSession: async () => ({ observe() {}, stop() {} }),
        stopOutput: async () => {}, onListening() {}, onError() {}, onMetrics() {},
    });
    await controller.start();
    assert.deepEqual(seconds, [0]);
});

test('the display is held from the moment a session is wanted until it ends', async () => {
    // A held display is the whole reason listening survives a long silence: capture is
    // foreground-only, so a display timeout ends the session before anyone speaks again.
    const h = harness();
    const starting = h.controller.start();
    assert.deepEqual(h.awake, [true], 'held before model loading, not after the first word');
    await starting;
    h.runs[0].end(); await tick();
    assert.deepEqual(h.awake, [true], 'renewing a native run is not the end of a session');
    await h.controller.stop();
    assert.deepEqual(h.awake, [true, false]);
});

test('a session that fails releases the display', async () => {
    let calls = 0;
    const h = harness({ start: async () => { if (++calls === 2) throw new Error('route lost'); return true; } });
    await h.controller.start(); h.runs[0].end(); await tick();
    assert.deepEqual(h.awake, [true, false]);
});

test('a start reports how long it took to reach listening, and a renewal does not', async () => {
    const lines = [], runs = [];
    let clock = 1000;
    const { ConversationCapture } = sourceLoader()('src/services/conversationCapture.ts');
    const controller = new ConversationCapture({
        capture: { start: async (seconds, callbacks) => { runs.push(callbacks); clock += 4200; return true; }, stop: async () => {} },
        createSession: async () => { clock += 300; return { observe() {}, stop() {} }; },
        stopOutput: async () => {}, onListening() {}, onError() {}, onMetrics() {},
        report: line => lines.push(line), now: () => clock,
    });
    await controller.start();
    assert.deepEqual(lines, ['start to listening 4500 ms: prepare 300 ms, recognition 4200 ms']);
    runs[0].end(); await tick();
    assert.equal(runs.length, 2);
    assert.deepEqual(lines.slice(1), ['capture ended and was renewed, 1 so far'], 'a renewal is not a start, and is counted');
    clock += 60000;
    await controller.stop();
    assert.equal(lines[2], 'conversation ended after 64 s of listening, capture renewed 1 times');
    await controller.stop();
    assert.equal(lines.length, 3, 'a second Stop has no conversation to report');
});

test('a conversation that never reached listening reports no duration, and active follows the intent', async () => {
    const lines = [];
    const { ConversationCapture } = sourceLoader()('src/services/conversationCapture.ts');
    const controller = new ConversationCapture({
        capture: { start: async () => false, stop: async () => {} },
        createSession: async () => ({ observe() {}, stop() {} }),
        stopOutput: async () => {}, onListening() {}, onError() {}, onMetrics() {},
        report: line => lines.push(line),
    });
    assert.equal(controller.active, false);
    const starting = controller.start();
    assert.equal(controller.active, true);
    await starting;
    assert.equal(controller.active, false);
    assert.deepEqual(lines, []);
});

test('a start that never reaches listening reports no timing', async () => {
    const lines = [];
    const { ConversationCapture } = sourceLoader()('src/services/conversationCapture.ts');
    const controller = new ConversationCapture({
        capture: { start: async () => false, stop: async () => {} },
        createSession: async () => ({ observe() {}, stop() {} }),
        stopOutput: async () => {}, onListening() {}, onError() {}, onMetrics() {},
        report: line => lines.push(line),
    });
    await controller.start();
    assert.deepEqual(lines, []);
});

test('Stop on the listening notification ends the conversation instead of renewing capture', async () => {
    const h = harness();
    await h.controller.start();
    h.runs[0].stopRequested();
    await tick();
    assert.equal(h.runs.length, 1, 'a renewal would reopen the microphone the wearer just closed');
    assert.equal(h.sessionStops(), 1);
    assert.deepEqual(h.states, [true, false]);
    assert.equal(h.awake.at(-1), false);
});

test('a held reply reaches its own handler, never the session, and only from the current run', async () => {
    const replies = [], observed = [], runs = [];
    const { ConversationCapture } = sourceLoader()('src/services/conversationCapture.ts');
    const controller = new ConversationCapture({
        capture: { start: async (seconds, callbacks) => { runs.push(callbacks); return true; }, stop: async () => {} },
        createSession: async () => ({ observe: value => observed.push(value.text), stop() {} }),
        stopOutput: async () => {}, onListening() {}, onError() {}, onMetrics() {}, onReply: value => replies.push(value.text), onReplyDraft: text => replies.push(`draft ${text}`),
    });
    await controller.start();
    runs[0].replyDraft('on our');
    runs[0].reply({ text: 'on our way', spokenFrom: 1, spokenTo: 2 });
    await controller.stop();
    runs[0].replyDraft('stale');
    runs[0].reply({ text: 'stale', spokenFrom: 3, spokenTo: 4 });
    assert.deepEqual(replies, ['draft on our', 'on our way']);
    assert.deepEqual(observed, []);
});
