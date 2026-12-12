import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { repeatsEarlier } = sourceLoader()('src/services/translationLeak.ts');

test('translations that render their context are caught', () => {
    assert.equal(repeatsEarlier("It's time to eat lunch. Alright, you must be hungry now.", ['Sit down, everyone.', 'Then you must be hungry.']), true);
    assert.equal(repeatsEarlier('On the afternoon of the 18th at around 3 PM, Gao Hong Station.', ['At around 3 p.m. on the 18th,', 'Gao Hong Station.']), true);
});

test('Chinese translations are compared by character pairs, so an English-to-Chinese leak is caught', () => {
    assert.equal(repeatsEarlier('我喝茶就好，我明天早上要开车回去，你们几点走？', ['我喝茶就好，我明天早上要开车回去。']), true);
    assert.equal(repeatsEarlier('大概九点半吧，吃完早饭就走。', ['你们几点走？要不要定个闹钟？']), false, 'a reply sharing a word or two is not a leak');
});

test('ordinary lines after their context are not flagged', () => {
    assert.equal(repeatsEarlier('Where was she admitted to?', ['Well, with my cousin too.', 'My cousin was admitted to university this year.']), false);
    assert.equal(repeatsEarlier("I'll go pick him up.", ['On the 18th at around 3 p.m.,', 'That day I had a break.']), false);
    assert.equal(repeatsEarlier('Okay, okay, okay.', ['Okay,', 'Mom,']), false, 'short earlier lines never count');
    assert.equal(repeatsEarlier('Then let\'s drink tea.', []), false, 'no context, nothing to repeat');
});
