import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { genderFromPitch } = sourceLoader()('src/services/voiceGender.ts');

test('clause pitch gives a voice gender only when enough of it was voiced', () => {
    assert.equal(genderFromPitch(130, 40), 'male');
    assert.equal(genderFromPitch(240, 40), 'female');
    assert.equal(genderFromPitch(165, 12), 'female', 'the boundary and the minimum count as enough');
    assert.equal(genderFromPitch(240, 5), undefined, 'too few voiced frames to judge');
    assert.equal(genderFromPitch(undefined, undefined), undefined, 'older builds send no pitch');
    assert.equal(genderFromPitch(0, 0), undefined);
});
