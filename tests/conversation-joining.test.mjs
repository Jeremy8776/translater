import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const settle = async () => { for (let index = 0; index < 6; index++) await tick(); };

/**
 * A session over fakes, for how committed pieces become entries and speech: joining short pieces, and the
 * voice each translation is spoken in. Translation echoes the text with its target language.
 */
function harness(config = {}, schedule, translate = async request => ({ text: `[${request.to}] ${request.text}` }), report) {
    const load = sourceLoader();
    const { ConversationSession } = load('src/services/conversationSession.ts');
    const { EngineRegistry } = load('src/services/translationEngine.ts');
    const engines = new EngineRegistry();
    engines.register({
        id: 'fake', offline: true, isReady: () => true,
        translate: async request => ({ from: request.from, to: request.to, engine: 'fake', ...await translate(request) }),
    });
    const spoken = [];
    const entries = [];
    let clock = 1000;
    const session = new ConversationSession(
        { selfLanguage: 'ENGLISH', otherLanguage: 'CHINESE', preferOffline: true, commit: { stabilityMs: 100, minUnits: 1 }, maxQueueDepth: 3, ...config },
        { engines, speak: async job => { spoken.push(job); }, identify: () => null, now: () => clock, schedule, report },
        { onEntry: entry => entries.push({ ...entry }), onError: () => {}, onBacklog: () => {} },
    );
    // Sentence-model finals, as the recogniser commits them: final at once, with when the words were heard.
    const sentence = async (text, at, pitch) => {
        session.observe({ text, isFinal: true, at, spokenFrom: at - 500, spokenTo: at, ...pitch });
        await settle();
    };
    return { session, spoken, entries, sentence, advance: ms => { clock += ms; } };
}

/** Manual timers: fire() runs the newest uncancelled one. */
function manualTimers() {
    const timers = [];
    return {
        schedule: (callback, ms) => { const timer = { callback, ms, cancelled: false }; timers.push(timer); return () => { timer.cancelled = true; }; },
        fire: () => { const timer = timers.filter(item => !item.cancelled).at(-1); if (timer) { timer.cancelled = true; timer.callback(); } },
    };
}

test('a short piece waits briefly to join the next piece; a long piece or a lone short piece is not held', async () => {
    const timers = manualTimers();
    const h = harness({ shortStitchMs: 1700 }, timers.schedule);
    await h.sentence('Okay,', 1000);
    assert.equal(h.spoken.length, 0, 'a short piece is not spoken on its own at once');
    h.advance(300);
    await h.sentence("everyone, let's eat before it gets cold.", 1300);
    assert.equal(h.spoken.length, 1, 'the joined sentence is spoken once, without waiting for the window');
    assert.match(h.spoken[0].text, /Okay, everyone, let's eat/);
    assert.equal(new Set(h.entries.map(entry => entry.id)).size, 1, 'one entry, not two');

    await h.sentence('Just tea for me, please.', 3000);
    assert.equal(h.spoken.length, 2, 'a long piece is spoken at once');
    await h.sentence('Good idea.', 3500);
    assert.equal(h.spoken.length, 3, 'a short complete sentence is spoken at once rather than held for someone else');
    h.advance(3000);
    await h.sentence('Wow,', 6000);
    assert.equal(h.spoken.length, 3);
    timers.fire();
    await settle();
    assert.deepEqual(h.spoken.at(-1).text, '[CHINESE] Wow,', 'a short piece with no continuation is still spoken when its window closes');

    // Two short pieces in a row, then the rest of the sentence: one entry, spoken once.
    h.advance(3000);
    await h.sentence('Okay,', 9000);
    h.advance(500);
    await h.sentence('everyone,', 9500);
    assert.equal(h.spoken.length, 4, 'still mid-sentence, so nothing new is spoken');
    h.advance(1200);
    await h.sentence("let's eat before it gets cold.", 10700);
    assert.equal(h.spoken.length, 5);
    assert.match(h.spoken.at(-1).text, /Okay, everyone, let's eat before it gets cold\./);
});

test('a clause judged by its pitch carries that voice gender to its spoken translation', async () => {
    const h = harness({ listenOnly: true });
    await h.sentence('来来来都坐下吧', 1000, { voicePitchHz: 130, voicedFrames: 40 });
    await h.sentence('你们都饿了吧', 2000, { voicePitchHz: 240, voicedFrames: 40 });
    await h.sentence('好的好的呀', 3000, { voicePitchHz: 240, voicedFrames: 3 });
    assert.deepEqual(h.entries.filter(entry => entry.status === 'complete').map(entry => entry.voiceGender), ['male', 'female', undefined]);
    assert.deepEqual(h.spoken.map(job => job.gender), ['male', 'female', undefined], 'too little voiced audio keeps the default voice');
});

test('a line that grew while it waited is translated as its latest version only', async () => {
    const requests = [];
    const h = harness({ shortStitchMs: 1700 }, manualTimers().schedule, async request => { requests.push(request.text); return { text: request.text }; });
    // Three pieces land before the translator gets to the first.
    for (const text of ['Okay,', 'everyone,', "let's eat."]) h.session.observe({ text, isFinal: true, at: 1000, spokenFrom: 500, spokenTo: 1000 });
    await settle();
    // The first is already with the translator; the middle version is skipped, never translated.
    assert.deepEqual(requests, ['Okay,', "Okay, everyone, let's eat."]);
});

test('a translation that runs on is never spoken, and the next line still is', async () => {
    const reports = [];
    const h = harness({}, undefined, async request => ({ text: request.text === 'Yes.' ? '我们今天晚上一起去吃饭然后看电影再去公园散步最后回家睡觉明天早上还要早起去上班' : `[zh] ${request.text}` }), message => reports.push(message));
    await h.sentence('Yes.', 1000);
    await h.sentence('Where is the station?', 4000);
    assert.deepEqual(h.spoken.map(job => job.text), ['[zh] Where is the station?']);
    assert.ok(reports.some(report => /^translation ran on \(4 chars in, \d+ out\), not spoken$/.test(report)), 'counted, never quoted');
});
