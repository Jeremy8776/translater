import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const load = () => sourceLoader()('src/services/textSegments.ts');
// Arrays built inside the loader's VM realm carry that realm's prototype, which
// deepStrictEqual rejects. Copy into a host array before comparing.
const units = value => [...value];

test('space-delimited text segments into words', () => {
    const { segment } = load();
    assert.deepEqual(units(segment('we are going to eat')), ['we', 'are', 'going', 'to', 'eat']);
});

test('Chinese segments per character because it carries no spaces', () => {
    const { segment } = load();
    assert.deepEqual(units(segment('我们今天去吃饭')), ['我', '们', '今', '天', '去', '吃', '饭']);
});

test('Japanese kana and kanji both segment per character', () => {
    const { segment } = load();
    assert.deepEqual(units(segment('今日はいい')), ['今', '日', 'は', 'い', 'い']);
});

test('code-switched speech splits at the script boundary', () => {
    const { segment } = load();
    assert.deepEqual(units(segment('我们用WiFi吧')), ['我', '们', '用', 'WiFi', '吧']);
});

test('Korean keeps its spacing rather than splitting per character', () => {
    const { segment } = load();
    assert.deepEqual(units(segment('안녕하세요 반갑습니다')), ['안녕하세요', '반갑습니다']);
});

test('empty and whitespace-only input yields no segments', () => {
    const { segment } = load();
    assert.deepEqual(units(segment('')), []);
    assert.deepEqual(units(segment('   \n  ')), []);
});

test('joining restores spacing for words and omits it between characters', () => {
    const { segment, joinSegments } = load();
    for (const text of ['we are going to eat', '我们今天去吃饭', '안녕하세요 반갑습니다']) {
        assert.equal(joinSegments(segment(text)), text, `round trip failed for ${text}`);
    }
});

test('a shared leading run is found in both scripts', () => {
    const { commonSegmentPrefix } = load();
    assert.deepEqual(units(commonSegmentPrefix(['we', 'are'], ['we', 'are', 'late'])), ['we', 'are']);
    assert.deepEqual(units(commonSegmentPrefix(['我', '们'], ['我', '们', '走'])), ['我', '们']);
    assert.deepEqual(units(commonSegmentPrefix(['我', '们'], ['你', '们'])), []);
});
