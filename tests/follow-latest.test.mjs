import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { FollowLatest, RETURN_MS } = sourceLoader()('src/services/followLatest.ts');

/** A list 400 tall holding 1000 of text, so its end is at offset 600. */
function list() {
    let clock = 0, due = null, jumps = 0;
    const schedule = (callback, ms) => {
        const mine = { callback, at: clock + ms };
        due = mine;
        return () => { if (due === mine) due = null; };
    };
    const follow = new FollowLatest(() => { jumps++; }, 48, schedule);
    return {
        follow,
        scroll: (y, height = 1000) => follow.scrolled({ contentOffset: { y }, contentSize: { height }, layoutMeasurement: { height: 400 } }),
        wait: ms => { clock += ms; if (due && due.at <= clock) { const { callback } = due; due = null; callback(); } },
        jumps: () => jumps, waiting: () => due !== null,
    };
}

test('new lines are followed until the reader scrolls back, and then nothing moves', () => {
    const t = list();
    t.follow.changed(); t.scroll(600);
    assert.equal(t.jumps(), 1);
    t.scroll(500); t.scroll(300);
    t.follow.changed(); t.wait(RETURN_MS - 1); t.follow.changed();
    assert.equal(t.jumps(), 1);
});

test('left alone long enough, it goes back to what arrived meanwhile', () => {
    const t = list();
    t.scroll(600); t.scroll(300); t.follow.changed();
    t.wait(RETURN_MS);
    assert.equal(t.jumps(), 1);
    t.follow.changed();
    assert.equal(t.jumps(), 2, 'and follows again');
});

test('with nothing new it stays put, and the next line brings it back', () => {
    const t = list();
    t.scroll(600); t.scroll(300);
    t.wait(RETURN_MS * 4);
    assert.equal(t.jumps(), 0);
    t.follow.changed();
    assert.equal(t.jumps(), 1);
});

test('any touch or scroll, up or down, starts the wait again', () => {
    const t = list();
    t.scroll(600); t.scroll(300); t.follow.changed();
    t.wait(RETURN_MS - 1); t.follow.touched();
    t.wait(RETURN_MS - 1); t.scroll(350);
    t.wait(RETURN_MS - 1);
    assert.equal(t.jumps(), 0);
    t.wait(1);
    assert.equal(t.jumps(), 1);
});

test('scrolling back down to the end follows again at once', () => {
    const t = list();
    t.scroll(600); t.scroll(300); t.scroll(590);
    assert.equal(t.waiting(), false);
    t.follow.changed();
    assert.equal(t.jumps(), 1);
});

test('its own scroll down, or a line that shrinks, is not taken for the reader', () => {
    const t = list();
    t.scroll(600);
    t.follow.changed(); t.scroll(650, 1300); t.scroll(800, 1300);
    t.follow.changed();
    assert.equal(t.jumps(), 2);
    t.scroll(900, 1300); t.scroll(850, 1250); t.follow.changed();
    assert.equal(t.jumps(), 3);
});

test('a message just sent is shown wherever the reader was, and no timer outlives the screen', () => {
    const t = list();
    t.scroll(600); t.scroll(300); t.follow.release();
    assert.equal(t.jumps(), 1);
    assert.equal(t.waiting(), false);
    t.scroll(600); t.scroll(300); t.follow.dispose();
    assert.equal(t.waiting(), false);
});
