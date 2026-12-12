import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { LANGUAGES, speechCode, typeOnly, typeOnlyNotice, spokenLanguageNames } = sourceLoader({})('src/config/languages.ts');

test('the recogniser hears English, Chinese, Japanese and Korean, by name or code', () => {
    assert.deepEqual(['ENGLISH', 'CHINESE', 'JAPANESE', 'KOREAN'].map(speechCode), ['en', 'zh', 'ja', 'ko']);
    assert.equal(speechCode('ja'), 'ja');
    assert.deepEqual([...spokenLanguageNames()], ['English', 'Chinese', 'Japanese', 'Korean']);
});

test('Spanish, French and German have no recogniser language, and neither does an unknown one', () => {
    assert.deepEqual(['SPANISH', 'FRENCH', 'GERMAN', 'KLINGON'].map(speechCode), ['', '', '', '']);
    assert.deepEqual(typeOnly(['ENGLISH', 'SPANISH']), ['SPANISH']);
    assert.deepEqual(typeOnly(['ENGLISH', 'KOREAN']), []);
});

test('a pair the phone can hear has no notice, so the conversation starts', () => {
    assert.equal(typeOnlyNotice(['ENGLISH', 'CHINESE']), null);
    assert.equal(typeOnlyNotice(['JAPANESE', 'KOREAN']), null);
});

test('a language the phone cannot hear is named, with the languages it can', () => {
    assert.deepEqual({ ...typeOnlyNotice(['ENGLISH', 'GERMAN']) }, {
        title: 'German works in Type only',
        body: 'This phone can hear English, Chinese, Japanese and Korean. Type German instead and the translation is the same.',
    });
    assert.equal(typeOnlyNotice(['FRENCH', 'SPANISH']).title, 'French and Spanish work in Type only');
});

test('every catalogue language states whether it can be heard', () => {
    for (const language of LANGUAGES) assert.ok(language.speech === null || /^[a-z]{2}$/.test(language.speech), language.id);
});
