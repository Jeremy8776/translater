import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const load = () => sourceLoader()('src/services/languageDetection.ts');
// Objects built inside the loader's VM realm carry that realm's prototype, which
// deepStrictEqual rejects. Copy into a host object before comparing.
const plain = value => ({ ...value });

test('a Chinese phrase is recognised as Chinese, not English', () => {
    const { detectLanguage } = load();
    assert.equal(detectLanguage('我们今天去吃饭', ['ENGLISH', 'CHINESE']), 'CHINESE');
});

test('an English phrase is recognised as English', () => {
    const { detectLanguage } = load();
    assert.equal(detectLanguage('where is the station', ['ENGLISH', 'CHINESE']), 'ENGLISH');
});

test('a mostly Chinese sentence with a borrowed English word is still Chinese', () => {
    const { detectLanguage } = load();
    assert.equal(detectLanguage('我们用WiFi吧', ['ENGLISH', 'CHINESE']), 'CHINESE');
});

test('a phrase holding two people answering each other splits by language', () => {
    const { splitByLanguage } = load();
    const runs = Array.from(splitByLanguage('are you hungry 我不饿 thank you', ['ENGLISH', 'CHINESE']), plain);
    assert.deepEqual(runs, [
        { text: 'are you hungry', language: 'ENGLISH' },
        { text: '我不饿', language: 'CHINESE' },
        { text: 'thank you', language: 'ENGLISH' },
    ]);
});

test('a borrowed word, a stray token or numbers do not split a phrase', () => {
    const { splitByLanguage } = load();
    const split = text => Array.from(splitByLanguage(text, ['ENGLISH', 'CHINESE']), plain);
    assert.deepEqual(split('我们用WiFi吧'), [{ text: '我们用WiFi吧', language: 'CHINESE' }]);
    assert.deepEqual(split('meet at 15 好'), [{ text: 'meet at 15好', language: 'ENGLISH' }]);
    assert.deepEqual(split(''), []);
});

test('lone fillers and one- or two-letter fragments are noise, short real replies are not', () => {
    const { isNoisePhrase } = load();
    for (const text of ['M', 'AS', '嗯', '啊。', 'um', '', '  ', '我', '吧']) assert.equal(isNoisePhrase(text), true, text);
    for (const text of ['好', '对', '是', 'OK', 'no', 'yes', 'DID SHE', '嗯 好的', '我不饿', 'S AT HALF PAST FOUR']) assert.equal(isNoisePhrase(text), false, text);
});

test('kana settles Japanese against Chinese rather than losing to ideographs', () => {
    const { dominantScript } = load();
    assert.equal(dominantScript('今日はいい天気'), 'kana');
    assert.equal(dominantScript('今天天气很好'), 'han');
});

test('digits and punctuation alone decide nothing', () => {
    const { detectLanguage } = load();
    assert.equal(detectLanguage('42 ... !', ['ENGLISH', 'CHINESE']), null);
    assert.equal(detectLanguage('', ['ENGLISH', 'CHINESE']), null);
});

test('two languages sharing an alphabet are refused rather than guessed', () => {
    const { detectLanguage } = load();
    assert.equal(detectLanguage('bonjour tout le monde', ['ENGLISH', 'FRENCH']), null,
        'guessing here would translate a sentence into the language it is already in');
});

test('direction follows the language that was actually spoken', () => {
    const { resolveDirection } = load();
    const theirs = resolveDirection('我们今天去吃饭', 'ENGLISH', 'CHINESE', null);
    assert.deepEqual(plain(theirs), { from: 'CHINESE', to: 'ENGLISH', source: 'language' });
    const mine = resolveDirection('where is the station', 'ENGLISH', 'CHINESE', null);
    assert.deepEqual(plain(mine), { from: 'ENGLISH', to: 'CHINESE', source: 'language' });
});

test('the spoken language beats the speaker when the two disagree', () => {
    const { resolveDirection } = load();
    // The wearer says something in the other language; it must not be translated into itself.
    const result = resolveDirection('我们今天去吃饭', 'ENGLISH', 'CHINESE', true);
    assert.equal(result.to, 'ENGLISH');
    assert.equal(result.source, 'language');
});

test('speaker identity is the fallback when the text cannot settle it', () => {
    const { resolveDirection } = load();
    assert.deepEqual(plain(resolveDirection('42', 'ENGLISH', 'CHINESE', true)),
        { from: 'ENGLISH', to: 'CHINESE', source: 'speaker' });
    assert.deepEqual(plain(resolveDirection('42', 'ENGLISH', 'CHINESE', false)),
        { from: 'CHINESE', to: 'ENGLISH', source: 'speaker' });
});

test('an unidentified speaker with unreadable text is treated as the other party', () => {
    const { resolveDirection } = load();
    const result = resolveDirection('42', 'ENGLISH', 'CHINESE', null);
    assert.equal(result.to, 'ENGLISH', 'their words reach the wearer rather than being read back');
});
