import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

/**
 * Holding to reply inside Listen: the wearer's line goes to the phone speaker in the other language, Listen carries
 * on, and the phone's own voice never comes back as someone at the table.
 */

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const settle = async () => { for (let index = 0; index < 8; index++) await tick(); };

/** Listen's real session with replies beside it; only the translator, the speaker and the clock are fakes. */
function table({ say = {}, speak, onSaying } = {}) {
    const load = sourceLoader();
    const { ConversationSession } = load('src/services/conversationSession.ts');
    const { EngineRegistry } = load('src/services/translationEngine.ts');
    const { ReplyTurns, withReplies } = load('src/services/replyTurns.ts');
    const jobs = [], entries = [], errors = [], reports = [], requests = [];
    let clock = 100000;
    const engines = new EngineRegistry();
    engines.register({
        id: 'fake', offline: true, isReady: () => true,
        translate: async request => {
            requests.push(request);
            const text = say[request.text] ?? `[${request.to}] ${request.text}`;
            if (text instanceof Error) throw text;
            return { text, from: request.from, to: request.to, engine: 'fake' };
        },
    });
    const playing = [];
    const play = job => { jobs.push(job); return speak ? speak(job) : new Promise(resolve => playing.push(resolve)); };
    const deps = { engines, speak: play, identify: () => null, now: () => clock, report: message => reports.push(message), onSaying };
    const events = { onEntry: entry => entries.push({ ...entry }), onError: message => errors.push(message), onBacklog: () => undefined };
    const session = new ConversationSession(
        { selfLanguage: 'ENGLISH', otherLanguage: 'CHINESE', preferOffline: true, commit: { stabilityMs: 100, minUnits: 1 }, maxQueueDepth: 4, listenOnly: true }, deps, events);
    const replies = new ReplyTurns({ self: 'ENGLISH', other: 'CHINESE' }, deps, events);
    const listening = withReplies(session, replies);
    let segmentId = 0;
    return {
        replies, listening, jobs, entries, errors, reports, requests,
        reply: async (text, extra = {}) => { const heard = replies.hear({ text, spokenFrom: clock - 2000, spokenTo: clock, ...extra }); await settle(); return heard; },
        family: async (text, from = clock - 900, to = clock) => { listening.observe({ text, isFinal: true, at: clock, segmentId: ++segmentId, spokenFrom: from, spokenTo: to }); await settle(); },
        wait: ms => { clock += ms; },
        finish: async (value = true) => { playing.shift()(value); await settle(); },
        at: () => clock,
    };
}

test('a reply is translated into the other language and sent to the reply speaker, as the wearer\'s line', async () => {
    const t = table();
    assert.equal(await t.reply('We are leaving at six.', { voicePitchHz: 110, voicedFrames: 60 }), true);
    assert.deepEqual(t.jobs.map(job => [job.destination, job.language, job.gender]), [['reply', 'CHINESE', 'male']]);
    const last = t.entries.at(-1);
    assert.deepEqual([last.isSelf, last.from, last.to, last.status], [true, 'ENGLISH', 'CHINESE', 'complete']);
});

test('a reply does not wait for headphone lines still being spoken', async () => {
    const t = table();
    await t.family('今天晚上我们一起吃饭吧');
    await t.family('你们想吃什么菜');
    assert.deepEqual(t.jobs.map(job => job.destination), ['earbuds'], 'the second line is queued');
    await t.reply('Anything is fine with me.');
    assert.deepEqual(t.jobs.map(job => job.destination), ['earbuds', 'reply']);
});

test('the phone\'s own reply heard by the microphone is neither shown nor translated back', async () => {
    const t = table({ say: { 'We are leaving at six.': '我们六点钟出发' } });
    await t.reply('We are leaving at six.');
    t.wait(2000);
    const shown = t.entries.length;
    await t.family('我们六点钟出发');
    // Misheard in part, and decoded only after the reply had ended: judged by when it was heard.
    const heardAt = t.at();
    await t.finish();
    t.wait(5000);
    await t.family('我们六点中出发', heardAt - 1500, heardAt);
    assert.equal(t.entries.length, shown);
    assert.equal(t.requests.length, 1);
    assert.ok(t.reports.every(message => !message.includes('六')), 'reports never carry words');
});

test('someone talking over the reply is kept, and after it nothing is touched', async () => {
    const t = table({ say: { 'We are leaving at six.': '我们六点钟出发' } });
    await t.reply('We are leaving at six.');
    t.wait(2000);
    await t.family('妈妈还没有收拾好行李呢');
    assert.equal(t.entries.at(-1).original, '妈妈还没有收拾好行李呢');
    await t.finish();
    t.wait(3000);
    await t.family('好');
    assert.equal(t.entries.at(-1).original, '好');
    await t.family('我们六点钟出发');
    assert.equal(t.entries.at(-1).original, '我们六点钟出发', 'family repeating it later is family');
});

test('captions stay blank while a reply sounds and return after its tail', async () => {
    const t = table();
    assert.equal(t.replies.sounding(), false);
    await t.reply('See you tomorrow then.');
    assert.equal(t.replies.sounding(), true);
    await t.finish();
    t.wait(600);
    assert.equal(t.replies.sounding(), false);
});

test('a reply that was never played leaves nothing to remove from the room', async () => {
    const t = table({ say: { 'See you tomorrow.': '明天见到你' }, speak: async () => false });
    await t.reply('See you tomorrow.');
    await t.family('明天见到你');
    assert.equal(t.entries.at(-1).original, '明天见到你');
});

test('an empty press or a bare filler says nothing', async () => {
    const t = table();
    assert.equal(await t.reply(''), false);
    assert.equal(await t.reply('Um.'), false);
    assert.equal(t.entries.length, 0);
    assert.equal(t.jobs.length, 0);
});

test('a reply that fails to translate, or runs on, is shown and never spoken', async () => {
    const t = table({ say: { 'Pass the salt please.': new Error('no translator'), 'Yes.': '好的。'.repeat(60) } });
    await t.reply('Pass the salt please.');
    assert.equal(t.entries.at(-1).status, 'failed');
    assert.deepEqual(t.errors, ['no translator']);
    await t.reply('Yes.');
    assert.equal(t.entries.at(-1).status, 'failed');
    assert.equal(t.jobs.length, 0);
});

test('the earlier reply is context for the next, and the family\'s Chinese is not', async () => {
    const t = table();
    await t.family('你们想吃什么菜');
    await t.reply('I like noodles.');
    await t.reply('She does not.');
    assert.deepEqual([...t.requests.at(-1).context], ['I like noodles.']);
});

test('what is said before a pause is translated at once, and used only if it was all of it', async () => {
    const t = table();
    t.replies.draft('We are leaving'); await settle();
    assert.equal(t.entries.length + t.jobs.length, 0, 'nothing is shown or said for a pause');
    await t.reply('We are leaving at six.');
    assert.deepEqual(t.requests.map(request => request.text), ['We are leaving', 'We are leaving at six.']);
    t.replies.draft('Bring a coat.'); t.replies.draft('Bring a coat.');
    await t.reply('Bring a coat.');
    assert.equal(t.requests.length, 3, 'the same words are not translated twice');
    assert.deepEqual([...t.requests.at(-1).context], ['We are leaving at six.'], 'nor without their context');
    assert.equal(t.entries.at(-1).translated, '[CHINESE] Bring a coat.');
    t.replies.draft('Um.'); await settle();
    assert.equal(t.requests.length, 3);
});

test('a draft that fails is translated again', async () => {
    const say = { 'Pass the salt please.': new Error('busy') };
    const t = table({ say });
    t.replies.draft('Pass the salt please.'); await settle();
    assert.deepEqual(t.errors, [], 'nobody is told about a draft');
    delete say['Pass the salt please.'];
    await t.reply('Pass the salt please.');
    assert.equal(t.entries.at(-1).status, 'complete');
});

test('phrases follow each other in one voice: the next is made ready, the rest join and hurry a little', async () => {
    const t = table({ speak: () => new Promise(() => undefined) });
    await t.reply('One of them is here.', { voicePitchHz: 110, voicedFrames: 200 });
    // Too short to judge, then judged wrongly.
    await t.reply('The other is not.', { voicePitchHz: 0, voicedFrames: 3 });
    assert.equal(t.jobs.length, 2, 'its voice is made while the first is being said');
    await t.reply('We could wait here.', { voicePitchHz: 190, voicedFrames: 60 });
    await t.reply('Or go on alone.');
    assert.equal(t.jobs.length, 2, 'the rest wait, so that they can join');
    assert.deepEqual(t.jobs.map(job => job.gender), ['male', 'male']);
    assert.ok(t.jobs[1].rate > t.jobs[0].rate && t.jobs[1].rate <= 1.3);
});

test('ending Listen ends replies with it', async () => {
    const t = table();
    t.listening.stop();
    assert.equal(await t.reply('Too late now.'), false);
    assert.equal(t.jobs.length, 0);
});

/** The button over a recorded list of native calls and a hand-turned clock. */
function button(able = true, release = async () => able) {
    const { ReplyControl } = sourceLoader()('src/services/replyControl.ts');
    const calls = [], states = [], timers = [];
    const control = new ReplyControl({
        holdPlayback: async held => { calls.push(['playback', held]); },
        holdReply: async down => { calls.push(['reply', down]); return down ? able : release(); },
        onState: state => states.push({ ...state }),
        schedule: (callback, ms) => { const timer = { callback, ms, live: true }; timers.push(timer); return () => { timer.live = false; }; },
    });
    return { control, calls, state: () => states.at(-1), fire: ms => { const timer = timers.find(item => item.live && item.ms === ms); timer.live = false; timer.callback(); }, live: () => timers.filter(item => item.live).length };
}

test('a press pauses the phone, a release resumes it, and the answer ends the wait', async () => {
    const b = button();
    b.control.hold(true); b.control.hold(true); await settle();
    assert.deepEqual(b.calls, [['playback', 'all'], ['reply', true]], 'a repeated press is one press');
    assert.deepEqual(b.state(), { held: true, working: false, saying: false, tapped: false, deaf: false, note: '' });
    b.control.hold(false); await settle();
    assert.deepEqual(b.calls.slice(2), [['reply', false], ['playback', 'none']]);
    assert.deepEqual(b.state(), { held: false, working: true, saying: false, tapped: false, deaf: false, note: '' });
    b.control.answered(true);
    assert.deepEqual(b.state(), { held: false, working: false, saying: false, tapped: false, deaf: false, note: '' });
    assert.equal(b.live(), 0);
});

test('an empty press says so, and two quick presses wait for both answers', async () => {
    const b = button();
    b.control.hold(true); b.control.hold(false); b.control.hold(true); b.control.hold(false); await settle();
    b.control.answered(true);
    assert.equal(b.state().working, true);
    b.control.answered(false);
    assert.equal(b.state().working, false);
    assert.match(b.state().note, /Nothing heard/);
});

test('a stuck press ends by itself and a lost answer is given up on', async () => {
    const { LONGEST_PRESS_MS, ANSWER_MS } = sourceLoader()('src/services/replyControl.ts');
    const b = button();
    b.control.hold(true); await settle();
    b.fire(LONGEST_PRESS_MS); await settle();
    assert.deepEqual(b.calls.at(-1), ['playback', 'none']);
    assert.match(b.state().note, /longest reply/);
    b.fire(ANSWER_MS);
    assert.equal(b.state().working, false);
    assert.match(b.state().note, /lost/);
});

test('ending while held, or a recogniser that cannot hear replies, never leaves the phone paused', async () => {
    const ended = button();
    ended.control.hold(true); ended.control.reset(); await settle();
    assert.deepEqual(ended.calls.at(-1), ['playback', 'none']);
    assert.equal(ended.live(), 0);
    const deaf = button(false);
    deaf.control.hold(true); await settle();
    assert.deepEqual(deaf.calls.at(-1), ['playback', 'none']);
    assert.equal(deaf.state().held, false);
    assert.match(deaf.state().note, /Not ready/);
});

test('one headphone tap opens the microphone until the next, and the phone talks only in the pauses', async () => {
    const b = button();
    b.control.act('spoken');
    assert.equal(b.state(), undefined, 'nothing open, nothing started');
    b.control.act('tap'); await settle();
    assert.equal(b.live(), 0, 'no time limit');
    b.control.act('speaking'); b.control.act('spoken'); b.control.act('speaking'); b.control.act('quiet'); await settle();
    assert.deepEqual(b.calls, [['playback', 'all'], ['reply', true], ['playback', 'none'], ['playback', 'all'], ['playback', 'none']]);
    b.control.answered(true); b.control.act('longest');
    assert.equal(b.state().held, true, 'nothing but the wearer closes it');
    b.control.act('tap'); await settle();
    assert.deepEqual(b.calls.at(-1), ['reply', false]);
    b.control.answered(false);
    assert.deepEqual(b.state(), { held: false, working: false, saying: false, tapped: false, deaf: false, note: '' }, 'turning it off after the last pause has lost nothing');
    b.control.hold(true); b.control.act('spoken'); await settle();
    assert.equal(b.state().held, true, 'a finger decides for itself');
});

test('turning the microphone off part way through a sentence says so when no words come', async () => {
    const b = button();
    b.control.act('tap'); b.control.act('speaking'); b.control.act('tap'); await settle();
    assert.deepEqual(b.calls.at(-1), ['playback', 'none']);
    b.control.answered(false);
    assert.match(b.state().note, /Nothing heard/);
});

test('the button follows an open microphone, and shows when the phone talks over it', async () => {
    const { replyPhase } = sourceLoader()('src/services/replyControl.ts');
    const b = button();
    const shown = [];
    const see = () => shown.push(replyPhase(b.state()));
    b.control.act('tap'); see();
    b.control.act('spoken'); b.control.saying(true); see();
    b.control.act('deaf'); see();
    b.control.act('hearing'); b.control.saying(false); see();
    b.control.act('deaf'); b.control.act('tap'); see();
    // In the order the screen gets them: the words are queued to be said, then the wait for them ends.
    b.control.saying(true); b.control.answered(true); see();
    b.control.saying(false); see();
    b.control.hold(true); see();
    b.control.reset(); see();
    assert.deepEqual(shown, ['open', 'open', 'waiting', 'open', 'working', 'saying', 'resting', 'held', 'resting']);
});

test('replies count as being said from the first word heard until the last is spoken or has failed', async () => {
    const seen = [];
    const t = table({ say: { 'Pass the salt please.': new Error('no translator') }, onSaying: busy => seen.push(busy) });
    await t.reply('We are leaving at six.');
    assert.equal(seen.at(-1), true);
    await t.finish();
    assert.equal(seen.at(-1), false);
    await t.reply('Pass the salt please.');
    assert.equal(seen.at(-1), false);
    await t.reply('See you tomorrow then.');
    t.listening.stop();
    const count = seen.length;
    await t.finish();
    assert.equal(seen.length, count, 'nothing after Listen has ended');
});

test('one headphone tap starts a reply and the next finishes it', async () => {
    const b = button();
    b.control.act('tap'); await settle();
    assert.deepEqual(b.calls, [['playback', 'all'], ['reply', true]]);
    assert.deepEqual([b.state().held, b.state().tapped], [true, true]);
    b.control.act('headphones');
    assert.match(b.state().note, /through your headphones\. Tap here/);
    b.control.act('tap'); await settle();
    assert.deepEqual(b.calls.slice(2), [['playback', 'headphones'], ['reply', false], ['playback', 'none']]);
    assert.deepEqual(b.state(), { held: false, working: true, saying: false, tapped: false, deaf: false, note: '' });
    b.control.answered(true);
    b.control.act('tap');
    assert.equal(b.state().held, true, 'and a third starts another');
});

test('heard through the headphones, the wearer talks on while the phone says what they said', async () => {
    const { replyPhase } = sourceLoader()('src/services/replyControl.ts');
    const b = button();
    b.control.act('tap'); b.control.act('speaking'); b.control.act('headphones');
    b.control.answered(true); b.control.saying(true); b.control.act('spoken'); b.control.act('speaking'); await settle();
    assert.deepEqual(b.calls, [['playback', 'all'], ['reply', true], ['playback', 'headphones']], 'replies are never held again');
    assert.equal(replyPhase(b.state()), 'open', 'and the button does not change');
    b.control.hold(true); b.control.hold(false); await settle();
    assert.deepEqual(b.calls.slice(3), [['reply', false], ['playback', 'none']], 'the button on the screen closes it');
    // The next starts on the phone's microphone again, until the link is up.
    b.control.act('tap'); await settle();
    assert.deepEqual(b.calls.at(-2), ['playback', 'all']);
    // A finger on the button still silences the phone, whichever microphone hears it.
    const held = button();
    held.control.hold(true); held.control.act('headphones'); await settle();
    assert.deepEqual(held.calls, [['playback', 'all'], ['reply', true]]);
});

test('headphones closing their microphone link finish a tapped reply and never start one', async () => {
    const b = button();
    b.control.act('finish');
    assert.equal(b.state(), undefined);
    b.control.act('tap'); b.control.act('finish'); await settle();
    assert.equal(b.state().working, true);
});

test('a finger on the button outranks the headphones', async () => {
    const b = button();
    b.control.hold(true); b.control.act('tap'); b.control.act('quiet');
    assert.equal(b.state().held, true);
    b.control.act('finish');
    assert.equal(b.state().held, true);
    assert.match(b.state().note, /phone's microphone/);
    b.control.hold(false);
    assert.equal(b.state().held, false);
});

test('losing the headphone microphone keeps the reply open and says so', async () => {
    for (const action of ['phone', 'lost']) {
        const b = button();
        b.control.act('tap'); b.control.act('headphones'); b.control.act(action); await settle();
        assert.equal(b.state().held, true, action);
        assert.match(b.state().note, /phone's microphone/);
        assert.deepEqual(b.calls.filter(([, value]) => value === false || value === 'none'), [], 'nothing was ended');
        assert.deepEqual(b.calls.at(-1), ['playback', 'all'], 'and the phone waits for a pause again');
        // The tap has gone with the headphones; the button on the screen finishes it.
        b.control.hold(true); b.control.hold(false); await settle();
        assert.deepEqual(b.calls.at(-1), ['playback', 'none']);
        b.control.answered(true);
        assert.equal(b.state().working, false);
    }
});

test('an open microphone survives the screen going off, and a held button does not', async () => {
    const b = button();
    b.control.act('tap'); b.control.leave();
    assert.equal(b.state().held, true);
    b.control.act('tap'); b.control.answered(true);
    b.control.hold(true); b.control.act('longest');
    b.control.answered(true);
    assert.match(b.state().note, /longest reply/);
    b.control.hold(true); b.control.leave();
    assert.equal(b.state().held, false, 'a finger that left with the app is a release');
});

test('playback waits for the headphones to be free, and not over the next reply', async () => {
    const waits = [];
    const b = button(true, () => new Promise((resolve, reject) => waits.push({ resolve, reject })));
    b.control.act('tap'); b.control.act('tap'); await settle();
    assert.deepEqual(b.calls.at(-1), ['reply', false], 'still paused while the link closes');
    b.control.act('tap'); waits[0].resolve(true); await settle();
    assert.deepEqual(b.calls.at(-1), ['reply', true], 'the next reply keeps it paused');
    b.control.act('tap'); waits[1].reject(new Error('bridge')); await settle();
    assert.deepEqual(b.calls.at(-1), ['playback', 'none'], 'a failed call never leaves it paused');
});

test('the screen names the one thing missing for replies', () => {
    const { replyBlocked } = sourceLoader()('src/services/replyControl.ts');
    assert.equal(replyBlocked({ build: true, sentences: true, voice: true }, 'Chinese'), '');
    assert.match(replyBlocked({ build: true, sentences: true, voice: false }, 'Chinese'), /Chinese voice/);
    assert.match(replyBlocked({ build: true, sentences: false, voice: true }, 'Chinese'), /Settings/);
    assert.match(replyBlocked({ build: false, sentences: true, voice: true }, 'Chinese'), /latest build/);
});

test('an earlier reply said again is not heard as someone talking, and the button says it is being said', async () => {
    const saying = [];
    const t = table({ say: { 'We are leaving at six.': '我们六点钟出发' }, speak: async () => true, onSaying: busy => saying.push(busy) });
    await t.reply('We are leaving at six.');
    t.wait(60000);
    saying.length = 0;
    let finish;
    const again = t.replies.aloud('我们六点钟出发', () => new Promise(resolve => { finish = resolve; }));
    assert.deepEqual(saying, [true]);
    const lines = t.entries.length;
    t.wait(2000);
    await t.family('我们六点钟出发');
    assert.equal(t.entries.length, lines, 'the phone\'s own voice');
    finish(true);
    assert.equal(await again, true);
    assert.equal(saying.at(-1), false);
});
