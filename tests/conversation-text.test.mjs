import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { textIn, forming, formingOriginal } = sourceLoader()('src/services/conversationText.ts');

const entry = (from, to, original, translated, status = 'complete') => ({ id: original, from, to, original, translated, status, isSelf: null, directedBy: 'language' });

test('a reader sees their own words as said and the other person\'s translated', () => {
    const theirs = entry('CHINESE', 'ENGLISH', '你们来啦', 'You are here');
    // Fields, not deepEqual: the loader builds objects in another context, so their prototypes differ.
    const translated = textIn(theirs, 'ENGLISH');
    assert.equal(translated.text, 'You are here');
    assert.equal(translated.own, false);
    const said = textIn(theirs, 'CHINESE');
    assert.equal(said.text, '你们来啦');
    assert.equal(said.own, true);
    assert.equal(textIn(entry('CHINESE', 'ENGLISH', '好', '', 'pending'), 'ENGLISH').text, '…');
    assert.equal(textIn(entry('CHINESE', 'ENGLISH', '好', '', 'failed'), 'ENGLISH').text, '');
});

test('words still being spoken form in the listener\'s view, not the speaker\'s', () => {
    const live = [{ text: '吃不完明天', translated: 'If we cannot finish, tomorrow', from: 'CHINESE', to: 'ENGLISH' }];
    assert.equal(forming(live, 'ENGLISH'), 'If we cannot finish, tomorrow …');
    assert.equal(forming(live, 'CHINESE'), '');
    // The words as spoken show beneath, in the speaker's language, before any translation arrives.
    assert.equal(formingOriginal(live, 'ENGLISH'), '吃不完明天');
    assert.equal(formingOriginal(live, 'CHINESE'), '');
});

test('a forming line shows an ellipsis until its translation arrives, and nothing when nobody is speaking', () => {
    assert.equal(forming([{ text: 'Just tea', translated: '', from: 'ENGLISH', to: 'CHINESE' }], 'CHINESE'), '…');
    assert.equal(forming([], 'ENGLISH'), '');
});
