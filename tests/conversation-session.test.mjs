import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const settle = async () => { for (let index = 0; index < 6; index++) await tick(); };

/**
 * Assemble a session over fakes. Recognition, translation and playback are all injected,
 * so the ordering this module owns can be checked without a device or a network.
 */
function harness(overrides = {}) {
    const load = sourceLoader();
    const { ConversationSession } = load('src/services/conversationSession.ts');
    const { EngineRegistry } = load('src/services/translationEngine.ts');

    const spoken = [];
    const entries = [];
    const errors = [];
    const backlogs = [];
    const reports = [];
    let clock = 1000;

    const engines = new EngineRegistry();
    engines.register(overrides.engine || {
        id: 'fake', offline: true, isReady: () => true,
        translate: async request => ({ text: `[${request.to}] ${request.text}`, from: request.from, to: request.to, engine: 'fake' }),
    });

    const session = new ConversationSession(
        {
            selfLanguage: 'ENGLISH', otherLanguage: 'CHINESE', preferOffline: true,
            commit: { stabilityMs: 100, minUnits: 1 }, maxQueueDepth: 3,
            ...overrides.config,
        },
        {
            engines,
            speak: async job => { spoken.push(job); return await overrides.speak?.(job); },
            identify: overrides.identify || (() => false),
            track: overrides.track,
            now: () => clock,
            schedule: overrides.schedule,
            report: message => reports.push(message),
        },
        {
            onEntry: entry => entries.push({ ...entry }),
            onError: message => errors.push(message),
            onBacklog: depth => backlogs.push(depth),
        },
    );
    return { session, spoken, entries, errors, backlogs, reports, advance: ms => { clock += ms; } };
}

/**
 * Drive a phrase to commitment through two stable hypotheses, then close the utterance the
 * way a recognizer does. Without the final, committer state leaks into the next utterance.
 */
async function say(session, text, at = 0, embedding = [1, 0, 0]) {
    session.observe({ text, isFinal: false, at }, embedding);
    session.observe({ text, isFinal: false, at: at + 200 }, embedding);
    session.observe({ text, isFinal: true, at: at + 300 }, embedding);
    await settle();
}

/** Manual timers for sentence stitching: fire() runs the newest uncancelled close. */
function manualTimers() {
    const timers = [];
    return {
        schedule: (callback, ms) => { const timer = { callback, ms, cancelled: false }; timers.push(timer); return () => { timer.cancelled = true; }; },
        fire: () => { const timer = timers.filter(item => !item.cancelled).at(-1); if (timer) { timer.cancelled = true; timer.callback(); } },
        pending: () => timers.filter(item => !item.cancelled).length,
    };
}

test('listening one way keeps a mixed phrase whole, gives earlier lines as context, and speaks only to headphones', async () => {
    const requests = [];
    const h = harness({
        identify: () => true, config: { listenOnly: true },
        engine: {
            id: 'fake', offline: true, isReady: () => true,
            translate: async request => { requests.push(request); return { text: `[${request.to}] ${request.text}`, from: request.from, to: request.to, engine: 'fake' }; },
        },
    });
    // Sentence-model finals, as SenseVoice commits them: final at once, with when the words were heard.
    const sentence = async (text, at, segmentId) => {
        h.session.observe({ text, isFinal: true, at, segmentId, spokenFrom: at - 900, spokenTo: at });
        await settle();
    };
    await sentence('来来来都坐下吧', 1000, 1);
    await sentence('恁都饿了吧', 2000, 2);
    await sentence('Daniel 喝啥', 3000, 3);
    const finished = h.entries.filter(entry => entry.status === 'complete');
    assert.deepEqual(finished.map(entry => [entry.from, entry.to, entry.original]),
        [['CHINESE', 'ENGLISH', '来来来都坐下吧'], ['CHINESE', 'ENGLISH', '恁都饿了吧'], ['CHINESE', 'ENGLISH', 'Daniel喝啥']],
        'real reduplication survives and a name inside Chinese is not split into an English line');
    // Copied into this realm: the loaded source builds its arrays in its own context.
    assert.deepEqual(Array.from(requests[0].context), [], 'the first line has no context');
    assert.deepEqual(Array.from(requests.at(-1).context), ['来来来都坐下吧', '恁都饿了吧'], 'the two previous lines, oldest first');
    assert.equal(h.spoken.length, 3);
    assert.ok(h.spoken.every(job => job.destination === 'earbuds'), 'never the phone speaker, even for a voice matched to the wearer');
});

test('a translation that repeats the lines before it is retranslated without context', async () => {
    const requests = [];
    const h = harness({
        identify: () => null, config: { listenOnly: true },
        engine: {
            id: 'fake', offline: true, isReady: () => true,
            translate: async request => {
                requests.push(Array.from(request.context ?? []));
                // The leak measured on the S24: a garbled clause rendered as the translation before it.
                const text = request.text === '中午吃的撒' && request.context?.length ? 'Alright, you must be hungry now.'
                    : request.text === '那都饿了吧' ? 'Then you must be hungry.' : `[${request.to}] ${request.text}`;
                return { text, from: request.from, to: request.to, engine: 'fake' };
            },
        },
    });
    const sentence = async (text, at) => { h.session.observe({ text, isFinal: true, at, spokenFrom: at - 900, spokenTo: at }); await settle(); };
    await sentence('那都饿了吧', 1000);
    await sentence('中午吃的撒', 2000);
    assert.deepEqual(requests, [[], ['那都饿了吧'], []], 'one retry, without context');
    assert.equal(h.entries.filter(entry => entry.status === 'complete').at(-1).translated, '[ENGLISH] 中午吃的撒');
    assert.equal(h.spoken.length, 2, 'the leaked version is never spoken');
    // A live run could not tell a retry from a busy phone, so the retry reports both attempts' durations.
    assert.equal(h.reports.length, 1);
    assert.match(h.reports[0], /^translation repeated its context after \d+ ms, retried in \d+ ms$/);
});

test('pieces of one sentence separated by short pauses become one entry, spoken once when it ends', async () => {
    const timers = manualTimers();
    const h = harness({ identify: () => null, config: { stitchMs: 1200 }, schedule: timers.schedule });
    await say(h.session, '我们今天', 0);
    h.advance(500);
    await say(h.session, '去吃饭', 1000);
    assert.equal(h.spoken.length, 0, 'nothing is spoken while the sentence may continue');
    assert.equal(new Set(h.entries.map(entry => entry.id)).size, 1);
    assert.equal(h.entries.at(-1).original, '我们今天去吃饭');
    assert.equal(h.entries.at(-1).translated, '[ENGLISH] 我们今天去吃饭');
    timers.fire();
    await settle();
    assert.deepEqual(h.spoken.map(job => job.text), ['[ENGLISH] 我们今天去吃饭']);
});

test('a change of language or a long pause starts a new sentence and releases the previous one', async () => {
    const timers = manualTimers();
    const h = harness({ identify: () => null, config: { stitchMs: 1200 }, schedule: timers.schedule });
    await say(h.session, 'are you hungry', 0);
    await say(h.session, '我不饿', 1000);
    assert.deepEqual(h.spoken.map(job => job.text), ['[CHINESE] are you hungry'], 'the language change closed the English sentence');
    h.advance(2000);
    await say(h.session, '我吃过了', 4000);
    assert.deepEqual(h.spoken.map(job => job.text), ['[CHINESE] are you hungry', '[ENGLISH] 我不饿'], 'the long pause closed the first Chinese sentence');
    assert.equal(new Set(h.entries.map(entry => entry.id)).size, 3);
});

test('with a sentence model, live partials never commit and the final sentence is translated once', async () => {
    const h = harness({ identify: () => null });
    h.session.observe({ text: '我妈包了', isFinal: false, at: 0, live: true });
    h.session.observe({ text: '我妈包了', isFinal: false, at: 500, live: true });
    await settle();
    assert.equal(h.entries.length, 0, 'streaming partials are captions only');
    h.session.observe({ text: '我妈包了一百多个呢！', isFinal: true, at: 900 });
    await settle();
    const done = h.entries.filter(entry => entry.status === 'complete');
    assert.deepEqual(done.map(entry => entry.original), ['我妈包了一百多个呢！']);
    assert.deepEqual(h.spoken.map(job => job.text), ['[ENGLISH] 我妈包了一百多个呢！']);
});

test('speaker evidence can label a translated phrase without delaying its speech', async () => {
    const h = harness({ track: () => ({ id: 'voice-1', confidence: 'stable' }) });
    h.session.observe({ text: 'hello there', isFinal: true, at: 900, segmentId: 7 });
    await settle();
    assert.equal(h.spoken.length, 1, 'translation and speech do not wait for voice analysis');
    assert.equal(h.entries.at(-1).speakerId, undefined);
    h.session.observeSpeaker(7, [1, 0, 0]);
    assert.equal(h.entries.at(-1).speakerId, 'voice-1');
    assert.equal(h.entries.at(-1).speakerConfidence, 'stable');
    assert.equal(h.spoken.length, 1, 'a later label never repeats playback');
});

test('stopping while a sentence is open speaks nothing afterwards', async () => {
    const timers = manualTimers();
    const h = harness({ identify: () => null, config: { stitchMs: 1200 }, schedule: timers.schedule });
    await say(h.session, 'see you tomorrow', 0);
    h.session.stop();
    assert.equal(timers.pending(), 0);
    timers.fire();
    await settle();
    assert.equal(h.spoken.length, 0);
});

test('a phrase holding both languages becomes one entry per language, each translated its own way', async () => {
    const h = harness({ identify: () => null });
    await say(h.session, 'are you hungry 我不饿');
    const done = h.entries.filter(entry => entry.status === 'complete');
    assert.deepEqual(done.map(entry => [entry.original, entry.to, entry.isSelf]), [
        ['are you hungry', 'CHINESE', true],
        ['我不饿', 'ENGLISH', false],
    ]);
    assert.equal(new Set(done.map(entry => entry.id)).size, 2);
});

test('the other party is translated into your language and sent to the earbuds', async () => {
    const h = harness({ identify: () => false });
    await say(h.session, '你好');
    assert.equal(h.spoken.length, 1);
    assert.equal(h.spoken[0].text, '[ENGLISH] 你好');
    assert.equal(h.spoken[0].destination, 'earbuds');
});

test('your own speech is translated into their language and sent to the phone speaker', async () => {
    const h = harness({ identify: () => true });
    await say(h.session, 'hello there');
    assert.equal(h.spoken[0].text, '[CHINESE] hello there');
    assert.equal(h.spoken[0].destination, 'speaker');
});

test('a genuinely unidentifiable phrase is never broadcast from the phone speaker', async () => {
    // No voice match, and digits reveal no language either: nothing is known about who
    // spoke, so it must stay private rather than being played aloud on a guess.
    const h = harness({ identify: () => null });
    await say(h.session, '2026');
    assert.equal(h.entries[0].isSelf, null);
    assert.equal(h.spoken[0].destination, 'earbuds');
});

test('a caption is published before translation and updated on completion', async () => {
    const h = harness();
    await say(h.session, '你好');
    assert.equal(h.entries[0].status, 'pending', 'the original is shown before the network is touched');
    assert.equal(h.entries[0].original, '你好');
    assert.equal(h.entries.at(-1).status, 'complete');
    assert.equal(h.entries.at(-1).translated, '[ENGLISH] 你好');
});

test('our own translated output is not translated again when it returns as a transcript', async () => {
    const h = harness();
    await say(h.session, 'the meeting is at four');
    assert.equal(h.spoken.length, 1);
    // The synthesised phrase comes back through the microphone a moment later.
    h.advance(1500);
    await say(h.session, '[ENGLISH] the meeting is at four', 1000);
    assert.equal(h.spoken.length, 1, 'the echo was rejected before reaching translation');
});

test('a translation failure keeps the original and reports the reason', async () => {
    const h = harness({
        engine: { id: 'bad', offline: true, isReady: () => true, translate: async () => { throw new Error('engine offline'); } },
    });
    await say(h.session, 'hello');
    assert.equal(h.entries.at(-1).status, 'failed');
    assert.equal(h.entries.at(-1).original, 'hello', 'the original survives so it can be retried');
    assert.deepEqual(h.errors, ['engine offline']);
    assert.equal(h.spoken.length, 0);
});

test('having no ready engine is reported rather than losing the phrase silently', async () => {
    const h = harness({ engine: { id: 'none', offline: true, isReady: () => false, translate: async () => ({}) } });
    await say(h.session, 'hello');
    assert.equal(h.entries.at(-1).status, 'failed');
    assert.match(h.errors[0], /no translation engine/i);
});

test('partial hypotheses never reach translation', async () => {
    const h = harness({ config: { commit: { stabilityMs: 5000, minUnits: 1 } } });
    h.session.observe({ text: 'half a thou', isFinal: false, at: 0 });
    h.session.observe({ text: 'half a thought', isFinal: false, at: 50 });
    await settle();
    assert.equal(h.spoken.length, 0, 'nothing is spoken while recognition is still revising');
});

test('stopping drops pending speech and refuses further input', async () => {
    const h = harness();
    h.session.stop();
    await say(h.session, 'too late');
    assert.equal(h.spoken.length, 0);
    assert.equal(h.entries.length, 0);
});

test('Chinese phrases flow through the session as readily as English', async () => {
    const h = harness({ identify: () => false });
    await say(h.session, '我们今天去吃饭');
    assert.equal(h.spoken.length, 1);
    assert.equal(h.spoken[0].text, '[ENGLISH] 我们今天去吃饭');
});

test('a phrase with no voice embedding and no readable language stays private', async () => {
    const h = harness({ identify: () => true });
    // No embedding: the recognizer could not supply one for this speech.
    h.session.observe({ text: '2026', isFinal: false, at: 0 });
    h.session.observe({ text: '2026', isFinal: true, at: 200 });
    await settle();
    assert.equal(h.spoken[0].destination, 'earbuds', 'an unknown voice is never broadcast aloud');
    assert.equal(h.entries[0].isSelf, null);
});

test('the verifier composes with the session without an adapter', async () => {
    const load = sourceLoader();
    const { SpeakerVerifier, buildVoiceprint } = load('src/services/speakerVerification.ts');
    const mine = [1, 0.1, 0];
    const verifier = new SpeakerVerifier(buildVoiceprint([mine, [1, 0.12, 0]], 0));
    const h = harness({ identify: embedding => verifier.identify(embedding) });
    await say(h.session, 'this is me', 0, mine);
    assert.equal(h.spoken[0].destination, 'speaker');
    await say(h.session, 'this is them', 2000, [0, 0, 1]);
    assert.equal(h.spoken[1].destination, 'earbuds');
});

test('direction comes from the language spoken, not from who is speaking', async () => {
    // The wearer speaks Chinese. Routing still sends it to the phone speaker because it is
    // their voice, but it must be translated into English, not back into Chinese.
    const h = harness({ identify: () => true });
    await say(h.session, '我们今天去吃饭');
    assert.equal(h.entries[0].to, 'ENGLISH');
    assert.equal(h.entries[0].directedBy, 'language');
    assert.equal(h.spoken[0].destination, 'speaker');
});

test('the other party speaking English is translated into Chinese', async () => {
    const h = harness({ identify: () => false });
    await say(h.session, 'where is the station');
    assert.equal(h.entries[0].to, 'CHINESE', 'their English does not get translated into English');
    assert.equal(h.entries[0].directedBy, 'language');
});

test('unreadable text falls back to the speaker for direction', async () => {
    const h = harness({ identify: () => true });
    await say(h.session, '2026');
    assert.equal(h.entries[0].directedBy, 'speaker');
    assert.equal(h.entries[0].to, 'CHINESE');
});

test('with no voice matching, your language routes your words to the phone speaker', async () => {
    // identify returns null throughout: no embedding model is provisioned yet.
    const h = harness({ identify: () => null });
    await say(h.session, 'where is the station');
    assert.equal(h.spoken[0].destination, 'speaker', 'English is the wearer, so it plays aloud');
    // The reply comes after the Chinese playback has finished, as it must in a real room.
    h.advance(3000);
    await say(h.session, '我们今天去吃饭', 3000);
    assert.equal(h.spoken[1].destination, 'earbuds', 'Chinese is the other party, so it plays privately');
});

test('voice matching still overrides the language stand-in when available', async () => {
    const h = harness({ identify: () => false });
    await say(h.session, 'where is the station');
    assert.equal(h.spoken[0].destination, 'earbuds', 'a matched voice beats the language guess');
});

test('an engine that is not offline is refused rather than used', async () => {
    const h = harness({
        config: { preferOffline: true },
        engine: { id: 'cloud', offline: false, isReady: () => true, translate: async () => ({ text: 'leaked' }) },
    });
    await say(h.session, '你好');
    assert.equal(h.spoken.length, 0, 'an engine that is not offline is never used; the app has no cloud translator');
    assert.match(h.errors[0], /no translation engine/i);
});


test('a single character is not committed on its own mid-utterance', async () => {
    // A unit is one character in Chinese, so a low threshold translates fragments.
    const h = harness({ config: { commit: { stabilityMs: 100, minUnits: 10 } } });
    h.session.observe({ text: '我', isFinal: false, at: 0 });
    h.session.observe({ text: '我们', isFinal: false, at: 200 });
    h.session.observe({ text: '我们今', isFinal: false, at: 400 });
    await settle();
    assert.equal(h.spoken.length, 0, 'nothing is translated until a real phrase exists');
});

test('an endpoint always flushes, however short the utterance', async () => {
    const h = harness({ config: { commit: { stabilityMs: 100, minUnits: 10 } } });
    h.session.observe({ text: '你好', isFinal: true, at: 0 });
    await settle();
    assert.equal(h.spoken.length, 1, 'a finished turn is never withheld for being short');
});

test('following continues while the reader is at the newest phrase', () => {
    const { isFollowing } = sourceLoader({
        react: { useRef: () => ({ current: null }), useState: value => [value, () => undefined] },
        'react-native': { StyleSheet: { create: styles => styles } },
        './Controls': {}, './ListeningPulse': {}, './FaceToFace': {}, './ReplyButton': {},
        '../theme/ThemeContext': {}, '../theme/theme': {},
        '../hooks/useConversation': {}, '../services/languageDetection': {},
    })('src/components/ConversationMode.tsx');
    const at = (offset, content, viewport) => ({ contentOffset: { y: offset }, contentSize: { height: content }, layoutMeasurement: { height: viewport } });
    assert.equal(isFollowing(at(600, 1000, 400), 48), true, 'scrolled to the end');
    assert.equal(isFollowing(at(570, 1000, 400), 48), true, 'a few pixels of drift still counts');
    assert.equal(isFollowing(at(100, 1000, 400), 48), false, 'deliberately reading further back');
});

test('slow first translations cannot be overtaken by later phrases', async () => {
    const calls = [];
    let release;
    const h = harness({ engine: {
        id: 'ordered', offline: true, isReady: () => true,
        translate: async request => {
            calls.push(request.text);
            if (request.text === 'first phrase') await new Promise(resolve => { release = resolve; });
            return { text: request.text + ' translated' };
        },
    } });
    h.session.observe({ text: 'first phrase', isFinal: true, at: 0 });
    h.session.observe({ text: 'second phrase', isFinal: true, at: 100 });
    await tick(); assert.deepEqual(calls, ['first phrase']);
    assert.equal(h.entries.filter(entry => entry.status === 'pending').length, 2);
    release(); await settle();
    assert.deepEqual(h.spoken.map(job => job.text), ['first phrase translated', 'second phrase translated']);
});

test('ending a conversation aborts the in-flight translation and drops waiting requests', async () => {
    let signal, release; const calls = [];
    const h = harness({ engine: { id: 'slow', offline: true, isReady: () => true,
        translate: request => { signal = request.signal; calls.push(request.text); return new Promise(resolve => { release = resolve; }); },
    } });
    h.session.observe({ text: 'first', isFinal: true, at: 0 });
    h.session.observe({ text: 'second', isFinal: true, at: 1 });
    h.session.stop(); assert.equal(signal.aborted, true);
    release({ text: 'too late' }); await settle();
    assert.deepEqual(calls, ['first']); assert.equal(h.spoken.length, 0);
});

test('an absent embedding does not reuse the previous speaker identity', async () => {
    const h = harness({ identify: () => true });
    await say(h.session, 'my voice'); h.advance(10000);
    h.session.observe({ text: '2026', isFinal: true, at: 2000 }); await settle();
    assert.equal(h.entries.at(-1).isSelf, null);
    assert.equal(h.spoken.at(-1).destination, 'earbuds');
});

test('people answering in the language being played are still heard', async () => {
    let release;
    let plays = 0;
    const h = harness({
        engine: { id: 'real', offline: true, isReady: () => true,
            translate: async request => ({ text: request.to === 'ENGLISH' ? 'we are going to the park tomorrow' : '好的明天见' }) },
        // Only the first playback is held open; later ones finish at once.
        speak: () => (++plays === 1 ? new Promise(resolve => { release = resolve; }) : Promise.resolve()),
    });
    h.session.observe({ text: '我们明天去公园', isFinal: true, at: 0 }); await settle();
    assert.equal(h.spoken.length, 1);
    const before = h.entries.length;
    // English playback is still sounding when the wearer answers in English.
    h.session.observe({ text: 'that sounds lovely what time', isFinal: true, at: 500, spokenFrom: 1000, spokenTo: 1800 }); await settle();
    assert.ok(h.entries.length > before, 'a reply over the playback becomes an entry');
    assert.equal(h.session.audible('we are going to the park tomorrow', { from: 1000, to: 3000 }), '', 'an accurate echo is still stripped');
    release(); await settle();
});

test('echo protection starts when queued output actually plays, even after a long backlog', async () => {
    let release;
    const h = harness({ speak: job => job.text.includes('first phrase') ? new Promise(resolve => { release = resolve; }) : Promise.resolve() });
    await say(h.session, 'first phrase'); await say(h.session, 'second phrase', 1000);
    h.advance(12000); release(); await settle();
    h.session.observe({ text: '[CHINESE] second phrase', isFinal: true, at: 2000 }); await settle();
    assert.equal(h.spoken.length, 2, 'queued output is still recognised as echo when it finally sounds');
});

test('listening one way, the wearer\'s own line is shown but never played into their ear', async () => {
    let release;
    const engine = {
        id: 'slow', offline: true, isReady: () => true,
        translate: request => new Promise(resolve => { release = () => resolve({ text: `[${request.to}] ${request.text}`, from: request.from, to: request.to, engine: 'slow' }); }),
    };
    const h = harness({ engine, config: { listenOnly: true }, identify: embedding => embedding[0] === 1, track: () => ({ id: 'voice-1', confidence: 'stable' }) });
    h.session.observe({ text: '我先说一句', isFinal: true, at: 900, segmentId: 3 });
    await settle();
    // The voice evidence arrives while the line is still translating, as it does on the phone.
    h.session.observeSpeaker(3, [1, 0, 0]);
    release();
    await settle();
    const done = h.entries.at(-1);
    assert.equal(done.status, 'complete');
    assert.equal(done.isSelf, true);
    assert.equal(done.speakerId, 'voice-1', 'a label that arrived mid-translation survives completion');
    assert.equal(h.spoken.length, 0);
});

test('listening one way, a line already in the wearer\'s language is shown as heard, not translated or played', async () => {
    const asked = [];
    const engine = { id: 'fake', offline: true, isReady: () => true, translate: async request => { asked.push(request); return { text: 'ok', from: request.from, to: request.to, engine: 'fake' }; } };
    const h = harness({ engine, config: { listenOnly: true }, identify: () => null });
    h.session.observe({ text: "YOU CAN'T CONFESS", isFinal: true, at: 900, segmentId: 1 });
    await settle();
    assert.deepEqual([h.entries.at(-1).translated, h.entries.at(-1).status], ["YOU CAN'T CONFESS", 'complete']);
    assert.equal(asked.length + h.spoken.length, 0);
    h.session.observe({ text: '他叫Daniel', isFinal: true, at: 1900, segmentId: 2 });
    await settle();
    assert.deepEqual([asked.length, h.spoken.length, [...asked[0].context].length], [1, 1, 0], 'a name inside Chinese is still Chinese');
});

test('listening one way, anyone who is not confidently the wearer is still played', async () => {
    const h = harness({ config: { listenOnly: true }, identify: () => null });
    h.session.observe({ text: '路上中不中', isFinal: true, at: 900, segmentId: 4 });
    h.session.observeSpeaker(4, [0, 0, 1]);
    await settle();
    assert.equal(h.entries.at(-1).isSelf, false);
    assert.equal(h.spoken.length, 1);
});
