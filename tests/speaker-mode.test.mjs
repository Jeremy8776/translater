import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

/**
 * Speaker mode: the wearer's own speech, translated into the other language and played through the phone
 * speaker. The phone hears its own playback, so anything recognised in the other language must be dropped.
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

test('speaker mode drops the other language: the phone\'s own playback is never translated back', async () => {
    const h = harness();
    await h.sentence('火车站在哪里');
    assert.equal(h.requests.length, 0, 'nothing in Chinese reaches the translator');
    assert.equal(h.spoken.length, 0);
    assert.equal(h.entries.length, 0, 'and nothing is shown');
    assert.deepEqual(h.reports, ['speaker mode dropped 1 of 1 runs in the other language'], 'counted, never quoted');
});

test('speaker mode keeps only the wearer\'s words from a phrase that also caught the playback', async () => {
    const h = harness();
    await h.sentence('火车站在哪里 I need to buy a ticket');
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].text, 'I need to buy a ticket');
    assert.equal(h.requests[0].to, 'CHINESE');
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
    // Speaker detects the language rather than fixing English, so its own Chinese playback comes back as Chinese.
    assert.deepEqual(plain(modePlan('speaker', 'ENGLISH', 'CHINESE')),
        { direction: 'out', recogniser: '', expected: 'en', voices: ['CHINESE'], waitsForGap: false, speakerAlways: true });
});
