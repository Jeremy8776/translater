import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const load = sourceLoader({ react: {}, 'react-native': {} });
const { captionThread, captionOpacity, askable, speakingSide, THREAD_LINES } = load('src/services/faceLayout.ts');
const { nextPosture, INITIAL_POSTURE, HOLD_MS } = load('src/services/posture.ts');
const { facePhrase } = load('src/config/facePhrases.ts');

const entry = (from, to, original, translated, status = 'complete') => ({ id: original, from, to, original, translated, status, isSelf: null, directedBy: 'language' });
const liveLine = (from, to, text, translated = '') => ({ from, to, text, translated });

const said = [
    entry('CHINESE', 'ENGLISH', '你好', 'Hello'),
    entry('ENGLISH', 'CHINESE', 'Hi there', '你好呀'),
    entry('CHINESE', 'ENGLISH', '吃了吗', 'Have you eaten?'),
];

test('a thread shows both people in order: theirs translated, the reader\'s own as heard', () => {
    const thread = captionThread(said, [], 'ENGLISH');
    assert.equal(JSON.stringify(thread.map(line => line.text)), JSON.stringify(['Hello', 'Hi there', 'Have you eaten?']));
    assert.equal(JSON.stringify(thread.map(line => line.mine)), JSON.stringify([false, true, false]));
    assert.equal(thread[2].entry.original, '吃了吗');
    assert.equal(thread[1].entry, null, 'your own line has nothing to replay');
    // The far half reads the same conversation the other way round.
    assert.equal(JSON.stringify(captionThread(said, [], 'CHINESE').map(line => line.text)), JSON.stringify(['你好', '你好呀', '吃了吗']));
    assert.equal(captionThread([], [], 'ENGLISH').length, 0);
});

test('words still being spoken join the end of the thread, and failed lines drop out', () => {
    const theirs = captionThread(said, [liveLine('CHINESE', 'ENGLISH', '明天', 'Tomorrow')], 'ENGLISH');
    assert.equal(theirs.at(-1).text, 'Tomorrow …');
    assert.equal(theirs.at(-1).live, true);
    assert.equal(theirs.at(-1).mine, false);
    const mine = captionThread(said, [liveLine('ENGLISH', 'CHINESE', 'Not yet')], 'ENGLISH');
    assert.equal(mine.at(-1).text, 'Not yet');
    assert.equal(mine.at(-1).mine, true);
    // A finished sentence still translating holds its place as unfinished.
    const pending = captionThread([...said, entry('CHINESE', 'ENGLISH', '走吧', '', 'pending')], [], 'ENGLISH');
    assert.equal(pending.at(-1).text, '…');
    assert.equal(pending.at(-1).live, true);
    assert.equal(captionThread([...said, entry('ENGLISH', 'CHINESE', 'Hmm', '', 'failed')], [], 'ENGLISH').length, 3);
});

test('a thread keeps only its newest lines, and older ones fade', () => {
    const many = Array.from({ length: THREAD_LINES + 3 }, (_, index) => entry('CHINESE', 'ENGLISH', `原${index}`, `Line ${index}`));
    const thread = captionThread(many, [], 'ENGLISH');
    assert.equal(thread.length, THREAD_LINES);
    assert.equal(thread.at(-1).text, `Line ${THREAD_LINES + 2}`);
    assert.equal(captionOpacity(0), 1);
    assert.ok(captionOpacity(2) < captionOpacity(1));
    assert.ok(captionOpacity(20) > 0, 'never fully gone while still in the thread');
});

test('a request is offered only right after the other person finishes a line', () => {
    assert.equal(askable(captionThread(said, [], 'ENGLISH')).original, '吃了吗');
    assert.equal(askable(captionThread(said, [], 'CHINESE')), null, 'the last line was the reader\'s own');
    assert.equal(askable(captionThread(said, [liveLine('CHINESE', 'ENGLISH', '明天')], 'ENGLISH')), null);
    assert.equal(askable([]), null);
});

test('the talker is found from the language of the live words', () => {
    assert.equal(speakingSide([liveLine('CHINESE', 'ENGLISH', '你')], 'ENGLISH', 'CHINESE'), 'other');
    assert.equal(speakingSide([liveLine('ENGLISH', 'CHINESE', 'So')], 'ENGLISH', 'CHINESE'), 'self');
    assert.equal(speakingSide([liveLine('ENGLISH', 'CHINESE', '')], 'ENGLISH', 'CHINESE'), null);
    assert.equal(speakingSide([], 'ENGLISH', 'CHINESE'), null);
});

test('posture changes only past a threshold held long enough, so a nudge never flips the layout', () => {
    let state = INITIAL_POSTURE;
    state = nextPosture(state, 60, 1000);
    assert.equal(state.flat, true, 'not yet held');
    state = nextPosture(state, 60, 1000 + HOLD_MS - 1);
    assert.equal(state.flat, true);
    state = nextPosture(state, 60, 1000 + HOLD_MS);
    assert.equal(state.flat, false, 'held up long enough');
    // Between the thresholds the posture stays as it is.
    state = nextPosture(state, 32, 5000);
    state = nextPosture(state, 32, 5000 + HOLD_MS * 2);
    assert.equal(state.flat, false);
    // A brief dip to flat that bounces back does not count.
    state = nextPosture(state, 10, 9000);
    state = nextPosture(state, 60, 9200);
    state = nextPosture(state, 60, 9000 + HOLD_MS * 2);
    assert.equal(state.flat, false);
    state = nextPosture(state, 10, 12000);
    state = nextPosture(state, 12, 12000 + HOLD_MS);
    assert.equal(state.flat, true);
});

test('fixed lines come in the reader\'s language, and English when there is none', () => {
    assert.equal(facePhrase('again', 'CHINESE'), '请再说一遍好吗？');
    assert.equal(facePhrase('slowerButton', 'JAPANESE'), 'ゆっくり');
    assert.equal(facePhrase('intro', 'ENGLISH').startsWith('This phone translates.'), true);
    assert.equal(facePhrase('again', 'KLINGON'), facePhrase('again', 'ENGLISH'));
    for (const language of ['ENGLISH', 'CHINESE', 'JAPANESE', 'KOREAN', 'SPANISH', 'FRENCH', 'GERMAN']) {
        for (const key of ['intro', 'again', 'slower', 'againButton', 'slowerButton']) assert.ok(facePhrase(key, language), `${language} ${key}`);
    }
});
