import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const load = sourceLoader();
const { RoomYield, BARGE_IN_MS, PROBE_MS, AGAIN_SETTLE_MS, LINE_LIFE_MS } = load('src/services/roomYield.ts');
const { OutputQueue } = load('src/services/outputRouter.ts');
const { ConversationSession } = load('src/services/conversationSession.ts');
const { EngineRegistry } = load('src/services/translationEngine.ts');

const flush = async () => { for (let turn = 0; turn < 30; turn++) await Promise.resolve(); };

/** Timers that fire when pass() moves the clock. */
function handClock() {
    let time = 1_000_000;
    let timers = [];
    return {
        clock: { now: () => time, schedule: (run, ms) => { const timer = { run, at: time + ms }; timers.push(timer); return timer; }, cancel: timer => { timers = timers.filter(item => item !== timer); } },
        pass: async ms => {
            const end = time + ms;
            for (;;) {
                await flush();
                const next = timers.filter(timer => timer.at <= end).sort((a, b) => a.at - b.at)[0];
                if (!next) break;
                time = next.at;
                timers = timers.filter(timer => timer !== next);
                next.run();
            }
            time = end;
            await flush();
        },
    };
}

function harness() {
    const { clock, pass } = handClock();
    const asked = [];
    const player = Object.fromEntries(['pause', 'resume', 'release', 'stop'].map(name => [name, () => asked.push(name)]));
    return { room: new RoomYield(player, () => {}, clock), asked, pass, clock };
}

test('someone who goes on talking while the phone is silent stops the line', async () => {
    const { room, asked, pass } = harness();
    const ended = room.begin();
    room.activity(true);
    await pass(BARGE_IN_MS);
    assert.deepEqual(asked, ['pause']);
    await pass(PROBE_MS);
    assert.deepEqual(asked, ['pause', 'stop']);
    assert.equal(ended(), true, 'the line knows a person stopped it');
});

test('the phone hearing itself pauses once and carries on', async () => {
    const { room, asked, pass, clock } = harness();
    const from = clock.now();
    const ended = room.begin();
    room.activity(true);
    await pass(BARGE_IN_MS + 400);
    room.activity(false);
    assert.deepEqual(asked, ['pause', 'resume']);
    room.activity(true);
    await pass(5000);
    assert.deepEqual(asked, ['pause', 'resume'], 'its own voice does not pause the same line again');
    assert.equal(ended(), false);
    assert.deepEqual(asked, ['pause', 'resume', 'release']);
    assert.equal(room.heardItself({ from: from + 300, to: from + 1200 }), true);
    assert.equal(room.heardItself({ from: from + 300, to: clock.now() + 2000 }), false, 'words that outlast the line are a person');
});

test('a short sound over a line, or talking with nothing playing, changes nothing', async () => {
    const { room, asked, pass } = harness();
    room.activity(true);
    await pass(5000);
    room.activity(false);
    const ended = room.begin();
    room.activity(true);
    await pass(BARGE_IN_MS - 100);
    room.activity(false);
    await pass(5000);
    assert.equal(ended(), false);
    assert.deepEqual(asked, []);
});

test('a line that ends while paused, and a conversation that ends, leave nothing paused', async () => {
    for (const finish of ['line', 'conversation']) {
        const { room, asked, pass } = harness();
        const ended = room.begin();
        room.activity(true);
        await pass(BARGE_IN_MS);
        if (finish === 'line') ended(); else room.reset();
        await pass(5000);
        assert.deepEqual(asked, ['pause', 'release'], finish);
    }
});

test('a gap is when the talking stops, and a line talked over waits for it to last', async () => {
    const { room, pass } = harness();
    room.activity(true);
    const opened = [];
    void room.gap().then(() => opened.push('first'));
    void room.gap(true).then(() => opened.push('again'));
    await pass(3000);
    assert.deepEqual(opened, []);
    room.activity(false);
    await pass(AGAIN_SETTLE_MS - 100);
    assert.deepEqual(opened, ['first']);
    room.activity(true);
    await pass(1000);
    room.activity(false);
    await pass(AGAIN_SETTLE_MS);
    assert.deepEqual(opened, ['first', 'again']);
});

/** A real session at a table: lines last lineMs, and the harness decides who talks when. */
function table(lineMs = 1000) {
    const { room, asked, pass, clock } = harness();
    const said = [];
    const reports = [];
    let cut = null;
    room.player.stop = () => { asked.push('stop'); cut?.(); };
    const engines = new EngineRegistry();
    engines.register({ id: 'test', offline: true, isReady: () => true, translate: async ({ text }) => ({ text: `<${text}>`, engineId: 'test' }) });
    const entries = new Map();
    const session = new ConversationSession(
        { selfLanguage: 'ENGLISH', otherLanguage: 'CHINESE', preferOffline: true, commit: { stabilityMs: 0, minUnits: 1 }, maxQueueDepth: 4 },
        {
            engines, identify: () => null, now: clock.now, room, report: message => reports.push(message),
            speak: async job => {
                said.push(job.text);
                const ended = room.begin();
                await new Promise(resolve => { cut = resolve; clock.schedule(resolve, lineMs); });
                return ended() ? 'interrupted' : true;
            },
        },
        { onEntry: entry => entries.set(entry.id, entry), onError: message => { throw new Error(message); }, onBacklog: () => {} },
    );
    let id = 0;
    const heard = (text, lastedMs = 1000) => session.observe({ text, isFinal: true, at: clock.now(), segmentId: ++id, spokenFrom: clock.now() - lastedMs, spokenTo: clock.now() });
    return { room, said, asked, reports, entries, session, pass, clock, heard };
}

test('translations made while someone talks are said together at the gap', async () => {
    const t = table();
    t.room.activity(true);
    t.heard('We are going to the station.');
    await t.pass(1000);
    t.heard('The train leaves at noon.');
    await t.pass(1000);
    assert.deepEqual(t.said, []);
    t.room.activity(false);
    await t.pass(100);
    assert.deepEqual(t.said, ['<We are going to the station.> <The train leaves at noon.>']);
});

test('a waiting line is not said to someone who has answered it, or once it is old', async () => {
    const t = table();
    t.room.activity(true);
    t.heard('We are going to the station.');
    await t.pass(500);
    t.heard('我们现在就出发吧');
    await t.pass(500);
    t.room.activity(false);
    await t.pass(2000);
    assert.deepEqual(t.said, ['<我们现在就出发吧>']);
    t.room.activity(true);
    t.heard('That was a long time ago.');
    await t.pass(LINE_LIFE_MS + 1000);
    t.room.activity(false);
    await t.pass(2000);
    assert.equal(t.said.length, 1);
    assert.equal(t.reports.filter(line => line.startsWith('speech dropped')).length, 2);
});

test('a line talked over by the same person is said once more; one that was answered is not', async () => {
    for (const answer of ['And bring your coat with you.', '好的我知道了']) {
        const t = table(3000);
        t.heard('We are going to the station.');
        await t.pass(100);
        t.room.activity(true);
        await t.pass(BARGE_IN_MS + PROBE_MS);
        assert.ok(t.asked.includes('stop'));
        t.room.activity(false);
        await t.pass(300);
        t.heard(answer);
        await t.pass(5000);
        const again = /[a-z]/.test(answer);
        assert.deepEqual(t.said.slice(1), [again ? `<We are going to the station.> <${answer}>` : `<${answer}>`]);
    }
});

test('what the phone heard itself say is shown but never said back', async () => {
    const t = table();
    t.heard('We are going to the station.');
    await t.pass(300);
    t.room.activity(true);
    await t.pass(BARGE_IN_MS + 100);
    t.room.activity(false);
    t.heard('所以头存在', 500);
    await t.pass(5000);
    assert.deepEqual(t.said, ['<We are going to the station.>']);
    assert.equal([...t.entries.values()].at(-1).status, 'complete');
});

test('without a room the queue never waits or repeats', async () => {
    const said = [];
    const queue = new OutputQueue(async job => { said.push(job.text); return 'interrupted'; }, { maxDepth: 5, onBacklog: () => {} });
    queue.enqueue({ id: 'a', text: 'a', language: 'ZH', destination: 'earbuds' });
    await flush();
    assert.deepEqual(said, ['a']);
});
