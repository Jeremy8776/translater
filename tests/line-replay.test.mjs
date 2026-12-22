import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const load = sourceLoader({ './offlineSpeechService': { OfflineSpeechService: {} }, './preferencesService': { PreferencesService: {} } });
const { LineReplay, replayOutput } = load('src/services/lineReplay.ts');

const line = (from, to, extra = {}) => ({ id: `${from}-1`, from, to, original: 'said', translated: 'translated', status: 'complete', isSelf: null, directedBy: 'language', ...extra });
const theirs = line('CHINESE', 'ENGLISH');
const reply = line('ENGLISH', 'CHINESE', { isSelf: true, voiceGender: 'male' });
const context = (extra = {}) => ({ listen: true, selfLanguage: 'ENGLISH', speakerAllowed: true, running: null, ...extra });
const running = { session: null, replies: null };

test('a tapped line goes where it went the first time', () => {
    assert.equal(replayOutput(theirs, context({ running })), 'earbuds-private', 'Listen never plays the room back to it');
    assert.equal(replayOutput(theirs, context()), 'earbuds', 'after Listen, the phone speaker stands in for missing headphones');
    assert.equal(replayOutput(reply, context({ running })), 'reply');
    const face = { listen: false };
    assert.equal(replayOutput(theirs, context(face)), 'earbuds');
    assert.equal(replayOutput(reply, context(face)), 'speaker');
    assert.equal(replayOutput(theirs, context({ ...face, speakerAllowed: false })), 'earbuds-private');
    assert.equal(replayOutput(reply, context({ ...face, speakerAllowed: false })), null, 'the speaker switch is off');
});

test('the translation is said in its own language and voice, and only once while it plays', async () => {
    const said = [];
    let finish;
    const replay = new LineReplay((...args) => { said.push(args); return new Promise(resolve => { finish = resolve; }); });
    const first = replay.again(reply, context());
    assert.equal(await replay.again(reply, context()), '');
    assert.deepEqual(said, [['translated', 'CHINESE', 'reply', 'male']]);
    finish('speaker');
    assert.equal(await first, '');
    void replay.again(reply, context());
    assert.equal(said.length, 2, 'and again once it has finished');
});

test('a line with no translation says nothing', async () => {
    let said = 0;
    const replay = new LineReplay(async () => { said++; return 'speaker'; });
    await replay.again(line('CHINESE', 'ENGLISH', { status: 'pending', translated: '' }), context());
    await replay.again(line('CHINESE', 'ENGLISH', { status: 'failed', translated: '' }), context());
    assert.equal(said, 0);
});

test('while a conversation runs, whoever removes the phone\'s voice is told what it says', async () => {
    const told = [];
    const part = name => ({ aloud: async (text, play) => { told.push([name, text]); return play(); } });
    const live = { session: part('room'), replies: part('replies') };
    const replay = new LineReplay(async () => 'speaker');
    await replay.again(theirs, context({ running: live }));
    await replay.again(reply, context({ running: live }));
    await replay.again(reply, context({ listen: false, running: { ...live, replies: null } }));
    assert.deepEqual(told, [['room', 'translated'], ['replies', 'translated'], ['room', 'translated']]);
});

test('Listen says why a tap was silent; Face to face keeps its controls on screen', async () => {
    const silent = new LineReplay(async () => 'no headphones');
    assert.match(await silent.again(theirs, context({ running })), /Connect headphones/);
    assert.equal(await silent.again(theirs, context({ listen: false, speakerAllowed: false })), '');
    // The app runs in one realm; the loader runs sources in another, so the failure is made there too.
    const broken = new LineReplay(async () => { throw new Error('Offline audio could not play.'); });
    assert.equal(await broken.again(theirs, context()), 'Offline audio could not play.');
    assert.equal(await broken.again(theirs, context({ listen: false })), '');
});
