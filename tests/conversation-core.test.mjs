import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const load = () => sourceLoader();

test('a word is only committed once it has survived the stability window', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const spoken = [];
    const committer = new PhraseCommitter({ stabilityMs: 300, minUnits: 2 }, phrase => spoken.push(phrase.text));

    committer.observe({ text: 'the meeting is', isFinal: false, at: 0 });
    assert.deepEqual(spoken, [], 'nothing has been seen for long enough yet');

    committer.observe({ text: 'the meeting is at', isFinal: false, at: 250 });
    assert.deepEqual(spoken, [], 'still inside the window for the earliest words');

    committer.observe({ text: 'the meeting is at four', isFinal: false, at: 400 });
    assert.deepEqual(spoken, ['the meeting is'], 'only words older than the window are spoken');
});

test('a revised tail is never spoken twice', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const spoken = [];
    const committer = new PhraseCommitter({ stabilityMs: 100, minUnits: 1 }, phrase => spoken.push(phrase.text));

    committer.observe({ text: 'send it to Ann', isFinal: false, at: 0 });
    committer.observe({ text: 'send it to Ann', isFinal: false, at: 200 });
    assert.deepEqual(spoken, ['send it to Ann']);

    committer.observe({ text: 'send it to Ann tomorrow', isFinal: true, at: 400 });
    assert.deepEqual(spoken, ['send it to Ann', 'tomorrow'], 'only the new words are spoken');
});

test('a final result that contradicts what was already spoken emits only the divergent tail', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const spoken = [];
    const committer = new PhraseCommitter({ stabilityMs: 100, minUnits: 1 }, phrase => spoken.push(phrase.text));

    committer.observe({ text: 'I need a taxi', isFinal: false, at: 0 });
    committer.observe({ text: 'I need a taxi', isFinal: false, at: 200 });
    assert.deepEqual(spoken, ['I need a taxi']);

    committer.observe({ text: 'I need a table', isFinal: true, at: 300 });
    assert.deepEqual(spoken, ['I need a taxi', 'table'], 'the shared prefix is not repeated');
});

test('short fragments are held back until they carry enough words', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const spoken = [];
    const committer = new PhraseCommitter({ stabilityMs: 100, minUnits: 3 }, phrase => spoken.push(phrase.text));

    committer.observe({ text: 'so', isFinal: false, at: 0 });
    committer.observe({ text: 'so anyway', isFinal: false, at: 200 });
    committer.observe({ text: 'so anyway we', isFinal: false, at: 400 });
    assert.deepEqual(spoken, [], 'two stable words is below the threshold');

    committer.observe({ text: 'so anyway we left', isFinal: false, at: 600 });
    assert.deepEqual(spoken, ['so anyway we']);
});

test('reset clears committed history so a new turn starts clean', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const spoken = [];
    const committer = new PhraseCommitter({ stabilityMs: 100, minUnits: 1 }, phrase => spoken.push(phrase.text));

    committer.observe({ text: 'hello', isFinal: true, at: 0 });
    committer.reset();
    committer.observe({ text: 'hello', isFinal: true, at: 100 });
    assert.deepEqual(spoken, ['hello', 'hello'], 'the same words are legitimate in a new turn');
});

test('each committed phrase carries a distinct identity', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const ids = [];
    const committer = new PhraseCommitter({ stabilityMs: 100, minUnits: 1 }, phrase => ids.push(phrase.id));
    committer.observe({ text: 'one', isFinal: true, at: 0 });
    committer.observe({ text: 'two', isFinal: true, at: 100 });
    assert.equal(ids.length, 2);
    assert.notEqual(ids[0], ids[1]);
});

test('text we just spoke is rejected when it returns as a transcript', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('the meeting is at four', 1000);
    assert.equal(rejector.shouldReject('the meeting is at four', 1200), true);
});

test('punctuation and casing differences do not defeat rejection', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('The meeting is at four.', 1000);
    assert.equal(rejector.shouldReject('the meeting is at four', 1200), true);
});

test('a partially recognised echo is still rejected', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('please could you pass the salt', 1000);
    assert.equal(rejector.shouldReject('could you pass the salt', 1300), true);
});

test('genuinely different speech is not rejected', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('the meeting is at four', 1000);
    assert.equal(rejector.shouldReject('what time is dinner', 1200), false);
});

test('the same words spoken long after we said them are allowed through', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('the meeting is at four', 1000);
    assert.equal(rejector.shouldReject('the meeting is at four', 20000), false);
});

test('a single short word is only rejected on an exact match', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('yes', 1000);
    assert.equal(rejector.shouldReject('yes', 1100), true);
    assert.equal(rejector.shouldReject('no', 1100), false);
});

test('expired entries are discarded rather than accumulating', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(1000);
    rejector.remember('one', 0);
    rejector.remember('two', 500);
    rejector.shouldReject('anything', 2000);
    assert.equal(rejector.size, 0);
});

const fakeEngine = (id, offline, ready, translate) => ({
    id, offline, isReady: () => ready,
    translate: translate || (async request => ({ text: `${request.text}|${id}`, from: request.from, to: request.to, engine: id })),
});

test('an offline engine is preferred when offline operation is requested', () => {
    const { EngineRegistry } = load()('src/services/translationEngine.ts');
    const registry = new EngineRegistry();
    registry.register(fakeEngine('net', false, true));
    registry.register(fakeEngine('local', true, true));
    assert.equal(registry.select(true).id, 'local');
    assert.equal(registry.select(false).id, 'net');
});

test('an engine that is not ready is never selected', () => {
    const { EngineRegistry } = load()('src/services/translationEngine.ts');
    const registry = new EngineRegistry();
    registry.register(fakeEngine('local', true, false));
    registry.register(fakeEngine('net', false, true));
    assert.throws(() => registry.select(true), /no translation engine/i, 'an engine that is not offline is never selected');
});

test('selecting with nothing ready fails with an actionable message', () => {
    const { EngineRegistry } = load()('src/services/translationEngine.ts');
    const registry = new EngineRegistry();
    registry.register(fakeEngine('local', true, false));
    assert.throws(() => registry.select(true), /no translation engine/i);
});

test('registering the same identifier twice replaces rather than duplicates', () => {
    const { EngineRegistry } = load()('src/services/translationEngine.ts');
    const registry = new EngineRegistry();
    registry.register(fakeEngine('local', true, true));
    registry.register(fakeEngine('local', true, true));
    assert.equal(registry.list().length, 1);
});



const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('your own speech goes to the phone speaker and theirs to your earbuds', () => {
    const { destinationFor } = load()('src/services/outputRouter.ts');
    assert.equal(destinationFor(true), 'speaker');
    assert.equal(destinationFor(false), 'earbuds');
});

test('an unresolved speaker routes to the earbuds, never the speaker', () => {
    const { destinationFor } = load()('src/services/outputRouter.ts');
    assert.equal(destinationFor(null), 'earbuds', 'broadcasting an unidentified voice aloud is the unsafe failure');
});

test('phrases are spoken one at a time in arrival order', async () => {
    const { OutputQueue } = load()('src/services/outputRouter.ts');
    const order = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const queue = new OutputQueue(async job => { if (job.text === 'first') await gate; order.push(job.text); }, { maxDepth: 5, onBacklog: () => {} });
    queue.enqueue({ id: '1', text: 'first', language: 'ZH', destination: 'earbuds' });
    queue.enqueue({ id: '2', text: 'second', language: 'ZH', destination: 'earbuds' });
    assert.deepEqual(order, []);
    release(); await tick(); await tick();
    assert.deepEqual(order, ['first', 'second']);
});

test('a growing backlog is reported and nothing is discarded', async () => {
    const { OutputQueue } = load()('src/services/outputRouter.ts');
    const depths = [];
    const done = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const queue = new OutputQueue(async job => { if (job.text === 'a') await gate; done.push(job.text); }, { maxDepth: 2, onBacklog: depth => depths.push(depth) });
    for (const text of ['a', 'b', 'c', 'd']) queue.enqueue({ id: text, text, language: 'ZH', destination: 'earbuds' });
    assert.ok(depths.length > 0, 'the backlog was surfaced');
    release(); await tick(); await tick(); await tick(); await tick();
    assert.deepEqual(done, ['a', 'b c d'], 'phrases queued for the same listener are spoken together; none is discarded');
});

test('queued translations for one listener merge, and pace rises with that listener\'s backlog', async () => {
    const { OutputQueue, speechRate, BASE_RATE, MAX_RATE } = load()('src/services/outputRouter.ts');
    const spoken = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const queue = new OutputQueue(async job => { if (job.id === 'a') await gate; spoken.push([job.text, job.destination, job.rate]); }, { maxDepth: 9, onBacklog: () => {} });
    queue.enqueue({ id: 'a', text: 'first', language: 'EN', destination: 'earbuds' });
    queue.enqueue({ id: 'b', text: 'you', language: 'EN', destination: 'earbuds' });
    queue.enqueue({ id: 'c', text: 'too', language: 'EN', destination: 'earbuds' });
    queue.enqueue({ id: 'd', text: '你好', language: 'ZH', destination: 'speaker' });
    await tick();
    assert.deepEqual(spoken.map(([text, destination]) => [text, destination]), [['你好', 'speaker']], 'the speaker does not wait for the headphones');
    assert.equal(spoken[0][2], BASE_RATE, 'nothing waiting in its lane: normal conversational pace');
    release(); await tick(); await tick(); await tick(); await tick();
    assert.deepEqual(spoken.slice(1).map(([text, destination]) => [text, destination]), [['first', 'earbuds'], ['you too', 'earbuds']]);
    assert.ok(spoken[2][2] > BASE_RATE, 'a merged backlog is spoken faster');
    assert.equal(speechRate(0), BASE_RATE);
    assert.equal(speechRate(50), MAX_RATE, 'pace is capped');
});

test('queued lines for one listener merge only when spoken in the same voice gender', async () => {
    const { OutputQueue } = load()('src/services/outputRouter.ts');
    const spoken = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const queue = new OutputQueue(async job => { if (job.id === 'a') await gate; spoken.push([job.text, job.gender]); }, { maxDepth: 9, onBacklog: () => {} });
    queue.enqueue({ id: 'a', text: 'first', language: 'EN', destination: 'earbuds', gender: 'male' });
    queue.enqueue({ id: 'b', text: 'he', language: 'EN', destination: 'earbuds', gender: 'male' });
    queue.enqueue({ id: 'c', text: 'said', language: 'EN', destination: 'earbuds', gender: 'male' });
    queue.enqueue({ id: 'd', text: 'she replied', language: 'EN', destination: 'earbuds', gender: 'female' });
    release(); await tick(); await tick(); await tick(); await tick();
    assert.deepEqual(spoken, [['first', 'male'], ['he said', 'male'], ['she replied', 'female']]);
});

test('headphones and speaker play at the same time; one lane never overlaps itself or merges two voices', async () => {
    const { OutputQueue } = load()('src/services/outputRouter.ts');
    const playing = new Map();
    const started = [];
    let overlapInLane = false;
    const gates = {};
    const queue = new OutputQueue(async job => {
        if (playing.get(job.destination)) overlapInLane = true;
        playing.set(job.destination, true);
        started.push(job.text);
        await new Promise(resolve => { gates[job.text] = resolve; });
        playing.set(job.destination, false);
    }, { maxDepth: 9, onBacklog: () => {} });
    queue.enqueue({ id: '1', text: 'hello', language: 'EN', destination: 'earbuds' });
    queue.enqueue({ id: '2', text: '你好', language: 'ZH', destination: 'speaker' });
    queue.enqueue({ id: '3', text: '谢谢', language: 'ZH', destination: 'earbuds' });
    await tick();
    assert.deepEqual(started, ['hello', '你好'], 'both lanes are sounding together');
    assert.equal(queue.depth, 3);
    gates.hello(); await tick(); await tick();
    assert.deepEqual(started, ['hello', '你好', '谢谢'], 'a different voice in the same lane is spoken separately, after');
    gates['你好'](); gates['谢谢'](); await tick(); await tick();
    assert.equal(overlapInLane, false);
    assert.equal(queue.depth, 0);
});

test('cancelling clears pending speech and reports an empty depth', async () => {
    const { OutputQueue } = load()('src/services/outputRouter.ts');
    const done = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const queue = new OutputQueue(async job => { if (job.text === 'a') await gate; done.push(job.text); }, { maxDepth: 5, onBacklog: () => {} });
    queue.enqueue({ id: 'a', text: 'a', language: 'ZH', destination: 'earbuds' });
    queue.enqueue({ id: 'b', text: 'b', language: 'ZH', destination: 'earbuds' });
    queue.cancel();
    release(); await tick(); await tick();
    assert.equal(done.includes('b'), false, 'pending speech was dropped by an explicit cancel');
    assert.equal(queue.depth, 0);
});

test('a synthesis failure does not stall the phrases behind it', async () => {
    const { OutputQueue } = load()('src/services/outputRouter.ts');
    const done = [];
    const failures = [];
    const queue = new OutputQueue(async job => {
        if (job.text === 'bad') throw new Error('voice unavailable');
        done.push(job.text);
    }, { maxDepth: 5, onBacklog: () => {}, onError: error => failures.push(error.message) });
    queue.enqueue({ id: '1', text: 'bad', language: 'ZH', destination: 'earbuds' });
    queue.enqueue({ id: '2', text: 'good', language: 'ZH', destination: 'earbuds' });
    await tick(); await tick(); await tick();
    assert.deepEqual(done, ['good']);
    assert.deepEqual(failures, ['voice unavailable']);
});

test('a cancelled speech queue refuses jobs without inventing backlog', async () => {
    const { OutputQueue } = load()('src/services/outputRouter.ts');
    const queue = new OutputQueue(async () => {}, { maxDepth: 2, onBacklog: depth => assert.equal(depth, 0) });
    queue.cancel();
    assert.equal(queue.enqueue({ id: 'late', text: 'late', language: 'EN', destination: 'earbuds' }), false);
    assert.equal(queue.depth, 0);
});


test('the speech backlog warning clears after queued playback catches up', async () => {
    const { OutputQueue } = load()('src/services/outputRouter.ts');
    const depths = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const queue = new OutputQueue(async job => { if (job.id === 'a') await gate; }, { maxDepth: 1, onBacklog: depth => depths.push(depth) });
    queue.enqueue({ id: 'a', text: 'a', language: 'EN', destination: 'earbuds' });
    queue.enqueue({ id: 'b', text: 'b', language: 'EN', destination: 'earbuds' });
    assert.equal(depths.at(-1), 2);
    release(); await tick();
    assert.equal(depths.at(-1), 0);
    assert.equal(queue.depth, 0);
});

// The project's primary pair is Chinese to English. These cases exist because the first
// version of both modules split on whitespace, which made them inert for Chinese while
// every English test still passed.

test('a queue that prepares ahead has one utterance playing and one ready, then joins the rest in turn', async () => {
    const { OutputQueue } = load()('src/services/outputRouter.ts');
    const spoken = [], ends = [];
    const queue = new OutputQueue(job => { spoken.push([job.text, Number(job.rate.toFixed(1))]); return new Promise(resolve => ends.push(resolve)); },
        { maxDepth: Infinity, ahead: true, maxRate: 1.3, onBacklog: () => {} });
    const say = (text, gender = 'male') => queue.enqueue({ id: text, text, language: 'CHINESE', destination: 'reply', gender });
    say('a'); say('b'); say('c'); say('d'); say('e');
    assert.deepEqual(spoken, [['a', 1.1], ['b', 1.2]]);
    assert.equal(queue.depth, 5);
    ends.shift()(); await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(spoken.at(-1), ['c d e', 1.3], 'no faster than it is allowed');
    say('f', 'female');
    ends.shift()(); await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(spoken.length, 3, 'another voice could overtake, so it waits until the last has ended');
    ends.shift()(); await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(spoken.at(-1)[0], 'f');
    ends.shift()(); await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(queue.depth, 0);
});

test('Chinese commits incrementally rather than emitting nothing', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const spoken = [];
    const committer = new PhraseCommitter({ stabilityMs: 100, minUnits: 2 }, phrase => spoken.push(phrase.text));

    committer.observe({ text: '我们', isFinal: false, at: 0 });
    assert.deepEqual(spoken, []);

    committer.observe({ text: '我们今天', isFinal: false, at: 200 });
    assert.deepEqual(spoken, ['我们'], 'the settled characters were released');

    committer.observe({ text: '我们今天去', isFinal: false, at: 400 });
    assert.deepEqual(spoken, ['我们', '今天'], 'only the newly settled characters follow');
});

test('a revised Chinese tail is not respoken', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const spoken = [];
    const committer = new PhraseCommitter({ stabilityMs: 100, minUnits: 2 }, phrase => spoken.push(phrase.text));
    committer.observe({ text: '我要一杯茶', isFinal: false, at: 0 });
    committer.observe({ text: '我要一杯茶', isFinal: false, at: 200 });
    assert.deepEqual(spoken, ['我要一杯茶']);
    committer.observe({ text: '我要一杯咖啡', isFinal: true, at: 300 });
    assert.deepEqual(spoken, ['我要一杯茶', '咖啡'], 'the shared characters are not repeated');
});

test('code-switched speech commits across the script boundary', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const spoken = [];
    const committer = new PhraseCommitter({ stabilityMs: 100, minUnits: 2 }, phrase => spoken.push(phrase.text));
    committer.observe({ text: '我们用WiFi', isFinal: false, at: 0 });
    committer.observe({ text: '我们用WiFi吧', isFinal: false, at: 200 });
    assert.deepEqual(spoken, ['我们用WiFi']);
});

test('a partially recognised Chinese echo is rejected', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('我们今天去吃饭', 1000);
    assert.equal(rejector.shouldReject('今天去吃饭', 1300), true, 'our own voice returning must not re-enter the pipeline');
});

test('different Chinese speech is not rejected as an echo', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('我们今天去吃饭', 1000);
    assert.equal(rejector.shouldReject('请给我菜单', 1300), false);
});

/** Load the on-device engine over a fake native bridge. */
function onDeviceHarness(native) {
    return sourceLoader({
        'react-native': { Platform: { OS: 'android' }, NativeModules: { MlKitTranslator: native } },
    })('src/services/engines/onDeviceEngine.ts');
}

test('the on-device engine declares itself offline', () => {
    const { createOnDeviceEngine } = onDeviceHarness({ translate: async () => 'x', isReady: async () => true });
    const engine = createOnDeviceEngine(() => ({ from: 'ENGLISH', to: 'CHINESE' }));
    assert.equal(engine.offline, true);
    assert.equal(engine.id, 'on-device');
});

test('the on-device engine is unready until the language packs exist', async () => {
    const { createOnDeviceEngine } = onDeviceHarness({ translate: async () => 'x', isReady: async () => false });
    const engine = createOnDeviceEngine(() => ({ from: 'ENGLISH', to: 'CHINESE' }));
    assert.equal(engine.isReady(), false);
    await tick();
    assert.equal(engine.isReady(), false, 'a missing pack never reports ready');
});

test('readiness is cached rather than asked on every phrase', async () => {
    let asks = 0;
    const { createOnDeviceEngine } = onDeviceHarness({
        translate: async () => 'x',
        isReady: async () => { asks++; return true; },
    });
    const engine = createOnDeviceEngine(() => ({ from: 'ENGLISH', to: 'CHINESE' }));
    engine.isReady(); engine.isReady(); engine.isReady();
    await Promise.all([engine.prepare(), engine.prepare(), engine.prepare()]);
    await tick(); await tick();
    assert.equal(asks, 1, 'one in-flight check serves concurrent callers');
    assert.equal(engine.isReady(), true);
});

test('the on-device engine translates through the native bridge with catalogue codes', async () => {
    const calls = [];
    const { createOnDeviceEngine } = onDeviceHarness({
        isReady: async () => true,
        translate: async (text, from, to) => { calls.push({ text, from, to }); return '你好'; },
    });
    const engine = createOnDeviceEngine(() => ({ from: 'ENGLISH', to: 'CHINESE' }));
    const outcome = await engine.translate({ text: 'hello', from: 'ENGLISH', to: 'CHINESE' });
    assert.equal(outcome.text, '你好');
    assert.equal(outcome.engine, 'on-device');
    assert.deepEqual({ ...calls[0] }, { text: 'hello', from: 'EN', to: 'ZH' });
});

test('an empty offline result is an error rather than a silent pass-through', async () => {
    const { createOnDeviceEngine } = onDeviceHarness({ isReady: async () => true, translate: async () => '   ' });
    const engine = createOnDeviceEngine(() => ({ from: 'ENGLISH', to: 'CHINESE' }));
    await assert.rejects(engine.translate({ text: 'hello', from: 'ENGLISH', to: 'CHINESE' }), /returned nothing/i);
});

test('without the native module the engine is simply unavailable', () => {
    const load = sourceLoader({ 'react-native': { Platform: { OS: 'android' }, NativeModules: {} } });
    const { createOnDeviceEngine, supportsOnDevice } = load('src/services/engines/onDeviceEngine.ts');
    assert.equal(supportsOnDevice(), false);
    assert.equal(createOnDeviceEngine(() => ({ from: 'ENGLISH', to: 'CHINESE' })).isReady(), false);
});

test('offline readiness can be asked directly for a settings surface', async () => {
    const asked = [];
    const load = sourceLoader({
        'react-native': { Platform: { OS: 'android' }, NativeModules: { MlKitTranslator: {
            translate: async () => 'x',
            isReady: async (from, to) => { asked.push({ from, to }); return true; },
        } } },
    });
    const { isOnDeviceReady } = load('src/services/engines/onDeviceEngine.ts');
    assert.equal(await isOnDeviceReady('ENGLISH', 'CHINESE'), true);
    assert.deepEqual({ ...asked[0] }, { from: 'EN', to: 'ZH' });
});

test('offline readiness is false rather than throwing without the native module', async () => {
    const load = sourceLoader({ 'react-native': { Platform: { OS: 'android' }, NativeModules: {} } });
    const { isOnDeviceReady } = load('src/services/engines/onDeviceEngine.ts');
    assert.equal(await isOnDeviceReady('ENGLISH', 'CHINESE'), false);
});
