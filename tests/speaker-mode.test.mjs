import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

/**
 * Speaker mode: the wearer's own speech, translated into the other language and played through the phone
 * speaker. The first language heard fixes the direction; the phone hears its own playback, so anything later
 * in the opposite language must be dropped.
 */

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const settle = async () => { for (let index = 0; index < 6; index++) await tick(); };

function harness(identify = () => null, extra = {}) {
    const load = sourceLoader();
    const { ConversationSession } = load('src/services/conversationSession.ts');
    const { EngineRegistry } = load('src/services/translationEngine.ts');
    const spoken = [], entries = [], requests = [], reports = [];
    let clock = 1000;
    const engines = new EngineRegistry();
    engines.register({
        id: 'fake', offline: true, isReady: () => true,
        translate: async request => { requests.push(request); return { text: `[${request.to}] ${request.text}`, from: request.from, to: request.to, engine: 'fake' }; },
    });
    const session = new ConversationSession(
        { selfLanguage: 'ENGLISH', otherLanguage: 'CHINESE', preferOffline: true, commit: { stabilityMs: 100, minUnits: 1 }, maxQueueDepth: 3, speakOnly: true, ...extra },
        { engines, speak: async job => { spoken.push(job); }, identify, now: () => clock, report: message => reports.push(message) },
        { onEntry: entry => entries.push({ ...entry }), onError: () => undefined, onBacklog: () => undefined },
    );
    // A sentence-model final, as SenseVoice commits it, with when its words were heard.
    const sentence = async text => {
        clock += 3000;
        session.observe({ text, isFinal: true, at: clock, spokenFrom: clock - 900, spokenTo: clock }, [1, 0, 0]);
        await settle();
    };
    // Push to talk: press, say a phrase heard over the last 0.9 s, then let go.
    const press = () => { clock += 100; session.hold(true); };
    const release = () => { clock += 100; session.hold(false); };
    return { session, spoken, entries, requests, reports, sentence, press, release, at: () => clock };
}

test('speaker mode translates the wearer\'s language into the other one and plays it on the phone speaker', async () => {
    const h = harness();
    await h.sentence('Where is the train station?');
    assert.deepEqual(h.requests.map(request => [request.from, request.to]), [['ENGLISH', 'CHINESE']]);
    assert.equal(h.spoken.length, 1);
    assert.equal(h.spoken[0].destination, 'speaker');
    assert.equal(h.spoken[0].language, 'CHINESE');
    assert.equal(h.entries.at(-1).isSelf, true);
});

test('after English locks the direction, Chinese is the phone\'s own playback and is never translated back', async () => {
    const h = harness();
    await h.sentence('Where is the train station?');
    await h.sentence('火车站在哪里');
    assert.equal(h.requests.length, 1, 'nothing in Chinese reaches the translator');
    assert.equal(h.spoken.length, 1);
    assert.equal(h.entries.filter(entry => entry.from === 'CHINESE').length, 0, 'and nothing is shown');
    assert.deepEqual(h.reports, ['speaker mode locked to ENGLISH', 'speaker mode dropped 1 of 1 runs'], 'counted, never quoted');
});

test('speaking Chinese first locks Chinese to English, and English is dropped from then on', async () => {
    const h = harness();
    await h.sentence('火车站在哪里');
    await h.sentence('Where is the train station?');
    await h.sentence('我要买票');
    assert.deepEqual(h.requests.map(request => [request.from, request.to, request.text]),
        [['CHINESE', 'ENGLISH', '火车站在哪里'], ['CHINESE', 'ENGLISH', '我要买票']]);
    assert.ok(h.spoken.every(job => job.destination === 'speaker' && job.language === 'ENGLISH'));
});

test('speaker mode keeps only the wearer\'s words from a phrase that also caught the playback', async () => {
    const h = harness();
    await h.sentence('Hello there, good evening.');
    await h.sentence('火车站在哪里 I need to buy a ticket');
    assert.equal(h.requests.length, 2);
    assert.equal(h.requests[1].text, 'I need to buy a ticket');
    assert.equal(h.requests[1].to, 'CHINESE');
});

test('lockRuns waits for a run in either language, and shownDirection follows the newest line', () => {
    const { lockRuns, shownDirection } = sourceLoader()('src/services/speakerLock.ts');
    const pair = ['ENGLISH', 'CHINESE'];
    const join = texts => texts.join(' ');
    assert.deepEqual(JSON.parse(JSON.stringify(lockRuns([{ text: '123', language: null }], null, pair, join))), { locked: null, text: '', dropped: 1 });
    assert.equal(lockRuns([{ text: '你好', language: 'CHINESE' }, { text: 'hello there', language: 'ENGLISH' }], null, pair, join).locked, 'CHINESE');
    const after = lockRuns([{ text: '123', language: null }, { text: '你好', language: 'CHINESE' }], 'ENGLISH', pair, join);
    assert.deepEqual([after.text, after.dropped], ['123', 1], 'a run in neither language stays with the wearer once locked');
    assert.equal(shownDirection([]), null);
    assert.deepEqual(JSON.parse(JSON.stringify(shownDirection([{ from: 'CHINESE', to: 'ENGLISH' }]))), { from: 'CHINESE', to: 'ENGLISH' });
});

test('speaker mode plays every kept line, even when a voice match says it is someone else', async () => {
    const h = harness(() => false);
    await h.sentence('Two coffees, please.');
    assert.equal(h.spoken.length, 1);
    assert.equal(h.spoken[0].destination, 'speaker');
});

test('each mode hears, translates and plays its own way', () => {
    const { modePlan } = sourceLoader()('src/config/conversationModes.ts');
    const plain = value => JSON.parse(JSON.stringify(value));
    assert.deepEqual(plain(modePlan('listen', 'ENGLISH', 'CHINESE')),
        { direction: 'in', recogniser: 'zh', expected: 'zh', voices: ['ENGLISH'], yieldsToRoom: false, holdToSpeak: false, speakerAlways: false, breathWaitMs: 0, reply: 'en' });
    assert.deepEqual(plain(modePlan('face', 'ENGLISH', 'CHINESE')),
        { direction: 'both', recogniser: '', expected: 'en,zh', voices: ['ENGLISH', 'CHINESE'], yieldsToRoom: true, holdToSpeak: false, speakerAlways: false, breathWaitMs: 0, reply: '' });
    // Speaker detects the language: the wearer may speak either, and its own playback comes back in the opposite one.
    assert.deepEqual(plain(modePlan('speaker', 'ENGLISH', 'CHINESE')),
        { direction: 'out', recogniser: '', expected: 'en,zh', voices: ['ENGLISH', 'CHINESE'], yieldsToRoom: false, holdToSpeak: true, speakerAlways: true, breathWaitMs: 4000, reply: '' });
    assert.equal(modePlan('speaker', 'ENGLISH', 'CHINESE', 'open').holdToSpeak, false, 'open mic is hands-free');
    assert.equal(modePlan('speaker', 'ENGLISH', 'CHINESE', 'hold').holdToSpeak, true);
});

test('holding to speak: only phrases spoken while the button is down are translated', async () => {
    const h = harness(() => null, { pushToTalk: true });
    await h.sentence('Is anyone there?');
    assert.equal(h.requests.length, 0, 'nothing before the first press');
    h.press();
    // The sentence model reports the audio's span; it began just after the press.
    h.session.observe({ text: 'Where is the station?', isFinal: true, at: h.at() + 1000, spokenFrom: h.at() + 50, spokenTo: h.at() + 900 });
    await settle();
    h.release();
    assert.deepEqual(h.requests.map(request => request.text), ['Where is the station?']);
    await h.sentence('火车站在哪里');
    assert.equal(h.requests.length, 1, 'the phone\'s own playback after letting go is dropped');
    assert.ok(h.reports.includes('speaker mode dropped a phrase spoken while the button was up'));
});

test('holding to speak: the final decode after letting go still counts, and each press may switch language', async () => {
    const h = harness(() => null, { pushToTalk: true });
    h.press();
    const from = h.at();
    h.release();
    // Letting go ends the sentence; its decode lands after the release but its audio was heard while held.
    h.session.observe({ text: 'Two coffees, please.', isFinal: true, at: h.at() + 300, spokenFrom: from + 10, spokenTo: h.at() - 10 });
    await settle();
    h.press();
    h.session.observe({ text: '谢谢你', isFinal: true, at: h.at() + 900, spokenFrom: h.at() + 20, spokenTo: h.at() + 800 });
    await settle();
    // Echo of the press's own playback, in the opposite language, while still held.
    h.session.observe({ text: 'Thank you', isFinal: true, at: h.at() + 2000, spokenFrom: h.at() + 1200, spokenTo: h.at() + 1900 });
    await settle();
    h.release();
    assert.deepEqual(h.requests.map(request => [request.from, request.to]), [['ENGLISH', 'CHINESE'], ['CHINESE', 'ENGLISH']]);
});

/** A Speaker mode session whose timers fire only when the test moves the clock. */
function scheduled(extra) {
    const timers = [];
    const load = sourceLoader();
    const { ConversationSession } = load('src/services/conversationSession.ts');
    const { EngineRegistry } = load('src/services/translationEngine.ts');
    const spoken = [], requests = [];
    let clock = 1000;
    const engines = new EngineRegistry();
    engines.register({
        id: 'fake', offline: true, isReady: () => true,
        translate: async request => { requests.push(request.text); return { text: `[${request.to}] ${request.text}`, from: request.from, to: request.to, engine: 'fake' }; },
    });
    const session = new ConversationSession(
        { selfLanguage: 'ENGLISH', otherLanguage: 'CHINESE', preferOffline: true, commit: { stabilityMs: 100, minUnits: 1 }, maxQueueDepth: 3, speakOnly: true, ...extra },
        {
            engines, speak: async job => { spoken.push(job.text); }, identify: () => null, now: () => clock,
            schedule: (callback, ms) => { const timer = { at: clock + ms, callback, live: true }; timers.push(timer); return () => { timer.live = false; }; },
        },
        { onEntry: () => undefined, onError: () => undefined, onBacklog: () => undefined },
    );
    // A piece the recogniser released, heard over the last 0.8 s up to `to` (default: now).
    const piece = async (text, to = clock) => {
        session.observe({ text, isFinal: true, at: clock, spokenFrom: to - 800, spokenTo: to });
        await settle();
    };
    const advance = async ms => {
        clock += ms;
        for (const timer of timers) if (timer.live && timer.at <= clock) { timer.live = false; timer.callback(); }
        await settle();
    };
    return { session, spoken, requests, piece, advance, at: () => clock };
}

test('holding to speak: an order cut into pieces is queued a sentence at a time while held (audio waits for the release in useConversation)', async () => {
    const h = scheduled({ pushToTalk: true });
    h.session.hold(true);
    await h.advance(2000);
    await h.piece('Can I get a large latte,');
    await h.advance(2000);
    await h.piece('two croissants,');
    assert.deepEqual(h.spoken, [], 'a sentence still going is not said in pieces');
    await h.advance(2000);
    await h.piece('and a bottle of water.');
    assert.deepEqual(h.spoken, ['[CHINESE] Can I get a large latte, two croissants, and a bottle of water.'], 'queued as soon as the sentence ends');
    await h.advance(1500);
    await h.piece('Do you have oat milk');
    const releasedAt = h.at();
    h.session.hold(false);
    await h.advance(400);
    // Letting go commits the window; its last clause ends at the release.
    await h.piece('with it?', releasedAt);
    assert.deepEqual(h.spoken.at(-1), '[CHINESE] Do you have oat milk with it?');
    await h.advance(5000);
    assert.equal(h.spoken.length, 2, 'each sentence once');
});

test('holding to speak: a release whose decode never arrives still speaks the line after the grace', async () => {
    const { RELEASE_GRACE_MS } = sourceLoader()('src/services/speakerLock.ts');
    const h = scheduled({ pushToTalk: true });
    h.session.hold(true);
    await h.advance(1500);
    await h.piece('Two coffees,');
    await h.advance(1500);
    await h.piece('one with sugar');
    h.session.hold(false);
    await h.advance(RELEASE_GRACE_MS - 1);
    assert.deepEqual(h.spoken, []);
    await h.advance(1);
    assert.deepEqual(h.spoken, ['[CHINESE] Two coffees, one with sugar']);
});

test('holding to speak: a new press finishes the last line, and each press is its own line', async () => {
    const h = scheduled({ pushToTalk: true });
    h.session.hold(true);
    await h.advance(1000);
    await h.piece('Hello');
    h.session.hold(true);
    await h.advance(1000);
    const releasedAt = h.at();
    h.session.hold(false);
    await h.piece('Thank you.', releasedAt);
    assert.deepEqual(h.spoken, ['[CHINESE] Hello', '[CHINESE] Thank you.']);
});

test('a line that grew while it waited is translated as its latest version only', async () => {
    const h = scheduled({ pushToTalk: true });
    h.session.hold(true);
    await h.advance(1000);
    // Three pieces land before the translator gets to the first.
    h.session.observe({ text: 'One latte,', isFinal: true, at: h.at(), spokenFrom: h.at() - 800, spokenTo: h.at() });
    h.session.observe({ text: 'one tea,', isFinal: true, at: h.at(), spokenFrom: h.at() - 800, spokenTo: h.at() });
    h.session.observe({ text: 'please', isFinal: true, at: h.at(), spokenFrom: h.at() - 800, spokenTo: h.at() });
    await settle();
    // The first is already with the translator; the middle version is skipped, never translated.
    assert.deepEqual(h.requests, ['One latte,', 'One latte, one tea, please']);
});

test('open mic: pieces short of a sentence end wait for the rest, then the sentence is spoken whole', async () => {
    const h = scheduled({ shortStitchMs: 1700 });
    await h.piece('I would like the chicken curry,');
    await h.advance(900);
    await h.piece('a side of rice,');
    assert.deepEqual(h.spoken, []);
    await h.advance(900);
    await h.piece('and some water please.');
    assert.deepEqual(h.spoken, ['[CHINESE] I would like the chicken curry, a side of rice, and some water please.']);
    // A piece left hanging is spoken once the pause outlasts the window.
    await h.piece('And the bill');
    await h.advance(1700);
    assert.deepEqual(h.spoken.at(-1), '[CHINESE] And the bill');
});

test('endsPress: only a piece reaching the release of the latest press ends it', () => {
    const { endsPress, RELEASE_END_SLACK_MS } = sourceLoader()('src/services/speakerLock.ts');
    assert.equal(endsPress([{ from: 1000, to: null }], { from: 1500, to: 2000 }), false, 'still held');
    assert.equal(endsPress([{ from: 1000, to: 3000 }], { from: 2500, to: 3000 }), true);
    assert.equal(endsPress([{ from: 1000, to: 3000 }], { from: 2000, to: 3000 - RELEASE_END_SLACK_MS - 1 }), false, 'a clause from mid-press');
    assert.equal(endsPress([{ from: 1000, to: 3000 }], null), false, 'no span, the grace timer decides');
    assert.equal(endsPress([], { from: 0, to: 1 }), false);
});

test('spokenWhileHeld judges by the audio span when there is one, else by arrival with a grace after letting go', () => {
    const { spokenWhileHeld, RELEASE_GRACE_MS } = sourceLoader()('src/services/speakerLock.ts');
    const holds = [{ from: 1000, to: 3000 }];
    assert.equal(spokenWhileHeld(holds, { from: 800, to: 1200 }, 5000), true, 'speech reaching back before the press');
    assert.equal(spokenWhileHeld(holds, { from: 3100, to: 3600 }, 3700), false, 'after letting go');
    assert.equal(spokenWhileHeld(holds, null, 3000 + RELEASE_GRACE_MS), true);
    assert.equal(spokenWhileHeld(holds, null, 3001 + RELEASE_GRACE_MS), false);
    assert.equal(spokenWhileHeld([{ from: 1000, to: null }], { from: 9000, to: 9500 }, 9600), true, 'still held');
    assert.equal(spokenWhileHeld([], null, 1000), false);
});

test('a translation that runs on is never spoken, and the next line still is', async () => {
    const load = sourceLoader();
    const { ConversationSession } = load('src/services/conversationSession.ts');
    const { EngineRegistry } = load('src/services/translationEngine.ts');
    const spoken = [], reports = [];
    let clock = 1000;
    const engines = new EngineRegistry();
    engines.register({
        id: 'fake', offline: true, isReady: () => true,
        translate: async request => ({ text: request.text === 'Yes.' ? '我们今天晚上一起去吃饭然后看电影再去公园散步最后回家睡觉明天早上还要早起去上班' : `[zh] ${request.text}`, from: request.from, to: request.to, engine: 'fake' }),
    });
    const session = new ConversationSession(
        { selfLanguage: 'ENGLISH', otherLanguage: 'CHINESE', preferOffline: true, commit: { stabilityMs: 100, minUnits: 1 }, maxQueueDepth: 3, speakOnly: true },
        { engines, speak: async job => { spoken.push(job.text); }, identify: () => null, now: () => clock, report: message => reports.push(message) },
        { onEntry: () => undefined, onError: () => undefined, onBacklog: () => undefined },
    );
    const say = async text => { clock += 3000; session.observe({ text, isFinal: true, at: clock, spokenFrom: clock - 900, spokenTo: clock }); await settle(); };
    await say('Yes.');
    await say('Where is the station?');
    assert.deepEqual(spoken, ['[zh] Where is the station?']);
    assert.ok(reports.some(report => /^translation ran on \(4 chars in, \d+ out\), not spoken$/.test(report)), 'counted, never quoted');
});
