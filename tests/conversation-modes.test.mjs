import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

test('each mode hears, translates and plays its own way', () => {
    const { modePlan } = sourceLoader()('src/config/conversationModes.ts');
    const plain = value => JSON.parse(JSON.stringify(value));
    assert.deepEqual(plain(modePlan('listen', 'ENGLISH', 'CHINESE')),
        { direction: 'in', recogniser: 'zh', expected: 'zh', voices: ['ENGLISH'], yieldsToRoom: false, reply: 'en' });
    assert.deepEqual(plain(modePlan('face', 'ENGLISH', 'CHINESE')),
        { direction: 'both', recogniser: '', expected: 'en,zh', voices: ['ENGLISH', 'CHINESE'], yieldsToRoom: true, reply: '' });
});
