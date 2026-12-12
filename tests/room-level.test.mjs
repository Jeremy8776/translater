import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { RoomLevel, QUIET_HOLD_MS } = sourceLoader()('src/services/roomLevel.ts');

test('a room that stays too quiet is reported, but only after the hold', () => {
    const room = new RoomLevel();
    // 5 dB between speech and the room: the level that scored 75% with ten lines lost on the S24.
    assert.equal(room.update(-52, -57, 1000), false, 'one quiet second is not a quiet room');
    assert.equal(room.update(-52, -57, 1000 + QUIET_HOLD_MS - 1), false);
    assert.equal(room.update(-52, -57, 1000 + QUIET_HOLD_MS), true);
});

test('a loud enough room clears it, and a short dip never raises it', () => {
    const room = new RoomLevel();
    for (let at = 0; at <= QUIET_HOLD_MS * 2; at += 1000) room.update(-46, -62, at); // 16 dB, scored 8%
    assert.equal(room.update(-46, -62, 20000), false);

    room.update(-52, -57, 21000);
    room.update(-52, -57, 23000);
    assert.equal(room.update(-46, -62, 24000), false, 'a two second dip is a pause, not a quiet room');

    // Once quiet, it takes a clearly good level to clear, not a borderline one.
    const quiet = new RoomLevel();
    quiet.update(-52, -57, 0);
    assert.equal(quiet.update(-52, -57, QUIET_HOLD_MS), true);
    assert.equal(quiet.update(-53, -61, QUIET_HOLD_MS + 1000), true, '8 dB is still too quiet to declare it fixed');
    assert.equal(quiet.update(-50, -62, QUIET_HOLD_MS + 2000), false, '12 dB clears it');
});

test('missing levels leave the judgement alone, and reset forgets it', () => {
    const room = new RoomLevel();
    room.update(-52, -57, 0);
    assert.equal(room.update(undefined, undefined, QUIET_HOLD_MS), false, 'no levels, no verdict yet');
    assert.equal(room.update(-52, -57, QUIET_HOLD_MS), true);
    assert.equal(room.update(undefined, -57, QUIET_HOLD_MS + 500), true, 'a missing level keeps the last verdict');
    room.reset();
    assert.equal(room.update(-52, -57, QUIET_HOLD_MS + 1000), false, 'after reset the hold starts again');
});
