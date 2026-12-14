import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { BargeIn } = sourceLoader()('src/services/roomYield.ts');

/** A BargeIn on a hand-cranked clock: fire() runs whatever timer is armed. */
function harness() {
    const stops = [];
    let armed = null;
    const barge = new BargeIn(() => stops.push('stop'), run => (armed = run), () => (armed = null), 500);
    return { barge, stops, fire: () => { const run = armed; armed = null; run?.(); }, armed: () => armed !== null };
}

test('someone who keeps talking over a translation stops it', () => {
    const h = harness();
    h.barge.begin();
    h.barge.activity(true);
    assert.equal(h.armed(), true);
    h.fire();
    assert.equal(h.stops.length, 1);
});

test('a short sound over a translation does not stop it', () => {
    const h = harness();
    h.barge.begin();
    h.barge.activity(true);
    h.barge.activity(false);
    assert.equal(h.armed(), false, 'the hold is cancelled when the room goes quiet');
    h.fire();
    assert.equal(h.stops.length, 0);
});

test('nothing is stopped while nothing plays, or after the line has ended', () => {
    const h = harness();
    h.barge.activity(true);
    assert.equal(h.armed(), false, 'talking with no playback arms nothing');
    h.barge.begin();
    assert.equal(h.armed(), true, 'a line that starts while someone talks is held to the same rule');
    h.barge.end();
    h.fire();
    assert.equal(h.stops.length, 0);
});

test('reset forgets the room and any playback', () => {
    const h = harness();
    h.barge.begin();
    h.barge.activity(true);
    h.barge.reset();
    assert.equal(h.armed(), false);
    h.barge.begin();
    assert.equal(h.armed(), false, 'after reset the room is quiet');
});
