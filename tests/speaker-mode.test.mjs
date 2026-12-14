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

function harness(identify = () => null) {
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
        { selfLanguage: 'ENGLISH', otherLanguage: 'CHINESE', preferOffline: true, commit: { stabilityMs: 100, minUnits: 1 }, maxQueueDepth: 3, speakOnly: true },
        { engines, speak: async job => { spoken.push(job); }, identify, now: () => clock, report: message => reports.push(message) },
        { onEntry: entry => entries.push({ ...entry }), onError: () => undefined, onBacklog: () => undefined },
    );
    // A sentence-model final, as SenseVoice commits it, with when its words were heard.
    const sentence = async text => {
        clock += 3000;
        session.observe({ text, isFinal: true, at: clock, spokenFrom: clock - 900, spokenTo: clock }, [1, 0, 0]);
        await settle();
    };
    return { session, spoken, entries, requests, reports, sentence };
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
        { direction: 'in', recogniser: 'zh', expected: 'zh', voices: ['ENGLISH'], waitsForGap: false, speakerAlways: false });
    assert.deepEqual(plain(modePlan('face', 'ENGLISH', 'CHINESE')),
        { direction: 'both', recogniser: '', expected: 'en,zh', voices: ['ENGLISH', 'CHINESE'], waitsForGap: true, speakerAlways: false });
    // Speaker detects the language: the wearer may speak either, and its own playback comes back in the opposite one.
    assert.deepEqual(plain(modePlan('speaker', 'ENGLISH', 'CHINESE')),
        { direction: 'out', recogniser: '', expected: 'en,zh', voices: ['ENGLISH', 'CHINESE'], waitsForGap: false, speakerAlways: true });
});
