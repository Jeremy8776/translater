import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { SpeakerTracker } = sourceLoader()('src/services/speakerTracker.ts');

test('a voice must repeat before it becomes a stable participant', () => {
    const tracker = new SpeakerTracker();
    const first = tracker.identify([1, 0, 0]);
    const repeat = tracker.identify([0.99, 0.01, 0]);
    assert.equal(first.id, 'voice-1');
    assert.equal(first.confidence, 'learning');
    assert.equal(repeat.id, 'voice-1');
    assert.equal(repeat.confidence, 'stable');
});

test('clearly different voices receive different conversation-local identities', () => {
    const tracker = new SpeakerTracker();
    tracker.identify([1, 0, 0]);
    assert.equal(tracker.identify([0, 1, 0]).id, 'voice-2');
});

test('an ambiguous voice stays unresolved and does not contaminate either profile', () => {
    const tracker = new SpeakerTracker();
    tracker.identify([1, 0]);
    const ambiguous = tracker.identify([0.65, 0.76]);
    assert.equal(ambiguous.id, null);
    assert.equal(ambiguous.confidence, 'unresolved');
    assert.equal(tracker.identify([0, 1]).id, 'voice-2');
});

test('invalid voice evidence is refused without creating an identity', () => {
    const tracker = new SpeakerTracker();
    assert.equal(tracker.identify([]).id, null);
    assert.equal(tracker.identify([Number.NaN]).id, null);
    assert.equal(tracker.identify([1, 0]).id, 'voice-1');
});
