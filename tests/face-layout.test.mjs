import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const load = sourceLoader({ react: {}, 'react-native': {} });
const { captionThread, captionOpacity, askable, THREAD_LINES } = load('src/services/faceLayout.ts');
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
    assert.equal(thread[1].entry.translated, '你好呀', 'a tap on your own line says its translation again');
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
    assert.equal(mine.at(-1).entry, null, 'nothing to say again yet');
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

test('fixed lines come in the reader\'s language, and English when there is none', () => {
    assert.equal(facePhrase('again', 'CHINESE'), '请再说一遍好吗？');
    assert.equal(facePhrase('slowerButton', 'JAPANESE'), 'ゆっくり');
    assert.equal(facePhrase('intro', 'ENGLISH').startsWith('This phone translates.'), true);
    assert.equal(facePhrase('again', 'KLINGON'), facePhrase('again', 'ENGLISH'));
    for (const language of ['ENGLISH', 'CHINESE', 'JAPANESE', 'KOREAN', 'SPANISH', 'FRENCH', 'GERMAN']) {
        for (const key of ['intro', 'again', 'slower', 'againButton', 'slowerButton']) assert.ok(facePhrase(key, language), `${language} ${key}`);
    }
});
