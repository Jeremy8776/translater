import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { collapseStutter, cleanRecognized } = sourceLoader()('src/services/textSegments.ts');

test('the recogniser silence token is removed without joining the words around it', () => {
    assert.equal(cleanRecognized('十五号SIL好'), '十五号 好');
    assert.equal(cleanRecognized('哎呀 SIL詹尔'), '哎呀 詹尔');
    assert.equal(cleanRecognized('好好好好好 SIL'), '好');
    assert.equal(cleanRecognized('SIL'), '');
    assert.equal(cleanRecognized('I LOVE DUMPLINGS'), 'I LOVE DUMPLINGS');
});

test('recogniser stutter measured through a speaker collapses to one character', () => {
    assert.equal(collapseStutter('你来啦快快快做快快做饭饭饭马马上就好'), '你来啦快做快快做饭马马上就好');
    assert.equal(collapseStutter('你的妈妈用手制制制制制作做他们'), '你的妈妈用手制作做他们');
    assert.equal(collapseStutter('我去泡泡泡泡茶'), '我去泡茶');
});

test('sentence-model text keeps real triple reduplication', () => {
    for (const text of ['来来来，都坐下吧', '中中中，那就喝茶', '坐坐坐']) assert.equal(cleanRecognized(text, false), text, text);
    assert.equal(cleanRecognized('十五号SIL好', false), '十五号 好', 'the silence token is still removed');
    assert.equal(cleanRecognized('<sil>', false), '', 'a FireRed silence token alone leaves nothing to translate');
    assert.equal(cleanRecognized('妈<sil>饺子凉了', false), '妈 饺子凉了');
});

test('genuine two-character reduplication, English and mixed text are untouched', () => {
    for (const text of ['妈妈', '看看这个', '快快坐', '清清楚楚', 'I LOVE DUMPLINGS', 'aaa bbb', '周末我们一起去 shopping 吧']) {
        assert.equal(collapseStutter(text), text, text);
    }
});
