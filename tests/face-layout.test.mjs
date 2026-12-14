import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const load = sourceLoader({ react: {}, 'react-native': {} });
const { subtitle, speakingSide, readingSide, halfWeights } = load('src/services/faceLayout.ts');
const { nextPosture, INITIAL_POSTURE, HOLD_MS } = load('src/services/posture.ts');
const { facePhrase } = load('src/config/facePhrases.ts');

const entry = (from, to, original, translated, status = 'complete') => ({ id: original, from, to, original, translated, status, isSelf: null, directedBy: 'language' });
const liveLine = (from, to, text, translated = '') => ({ from, to, text, translated });

const said = [
    entry('CHINESE', 'ENGLISH', '你好', 'Hello'),
    entry('ENGLISH', 'CHINESE', 'Hi there', '你好呀'),
    entry('CHINESE', 'ENGLISH', '吃了吗', 'Have you eaten?'),
];

test('a subtitle shows the other person\'s latest line large and the one before it small', () => {
    const line = subtitle(said, [], 'ENGLISH');
    assert.equal(line.current, 'Have you eaten?');
    assert.equal(line.previous, 'Hello');
    assert.equal(line.live, false);
    assert.equal(line.entry.original, '吃了吗');
    // The reader's own words never become their subtitle.
    assert.equal(subtitle(said, [], 'CHINESE').current, '你好呀');
    assert.equal(subtitle([], [], 'ENGLISH').current, '');
});

test('words still being spoken replace the subtitle, and the last line moves up', () => {
    const line = subtitle(said, [liveLine('CHINESE', 'ENGLISH', '明天', 'Tomorrow')], 'ENGLISH');
    assert.equal(line.current, 'Tomorrow …');
    assert.equal(line.live, true);
    assert.equal(line.previous, 'Have you eaten?');
    assert.equal(line.entry, null);
    // A finished sentence still translating shows as unfinished, not as the old line.
    const pending = subtitle([...said, entry('CHINESE', 'ENGLISH', '走吧', '', 'pending')], [], 'ENGLISH');
    assert.equal(pending.current, '…');
    assert.equal(pending.previous, 'Have you eaten?');
});

test('the talker is found from the language of the live words', () => {
    assert.equal(speakingSide([liveLine('CHINESE', 'ENGLISH', '你')], 'ENGLISH', 'CHINESE'), 'other');
    assert.equal(speakingSide([liveLine('ENGLISH', 'CHINESE', 'So')], 'ENGLISH', 'CHINESE'), 'self');
    assert.equal(speakingSide([liveLine('ENGLISH', 'CHINESE', '')], 'ENGLISH', 'CHINESE'), null);
    assert.equal(speakingSide([], 'ENGLISH', 'CHINESE'), null);
});

test('the half that grows is the listener\'s: of the talker now, else of the last line', () => {
    assert.equal(readingSide(said, [], 'ENGLISH', 'CHINESE'), 'self');
    assert.equal(readingSide(said, [liveLine('ENGLISH', 'CHINESE', 'Yes')], 'ENGLISH', 'CHINESE'), 'other');
    // A failed line is skipped: nobody has anything new to read from it.
    assert.equal(readingSide([...said, entry('ENGLISH', 'CHINESE', 'Hmm', '', 'failed')], [], 'ENGLISH', 'CHINESE'), 'self');
    assert.equal(readingSide([], [], 'ENGLISH', 'CHINESE'), null);
    assert.equal(halfWeights('self').self, 3);
    assert.equal(halfWeights('other').other, 3);
    assert.equal(halfWeights(null).self, halfWeights(null).other);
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
