import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { tickerTravel } = sourceLoader({
    react: { useEffect: () => {}, useRef: () => ({ current: null }), useState: () => [0, () => {}] },
    'react-native': { Animated: { Value: class {} }, Easing: {}, StyleSheet: { create: styles => styles } },
})('src/components/StatusTicker.tsx');

test('a status line that fits is left alone', () => {
    for (const content of [200, 340]) {
        const travel = tickerTravel(content, 340);
        assert.equal(travel.distance, 0);
        assert.equal(travel.durationMs, 0);
    }
});

test('a tail of a few pixels is not worth moving the line for', () => {
    // Rounding between the measured text and its box should not start an animation that
    // travels three pixels and back for as long as the condition lasts.
    assert.equal(tickerTravel(343, 340).distance, 0);
    assert.equal(tickerTravel(346, 340).distance, 6);
});

test('an overflowing line travels exactly its hidden tail, at a reading speed', () => {
    // "Too quiet to hear - move the phone closer to whoever is speaking" runs about 90 px past
    // the status box on the S24, which is two seconds of travel each way.
    const travel = tickerTravel(430, 340);
    assert.equal(travel.distance, 90, 'stops with the last word flush, never scrolling into blank space');
    assert.equal(travel.durationMs, 2000);
});

test('travel time grows with the tail so every message reads at one speed', () => {
    const short = tickerTravel(385, 340);
    const long = tickerTravel(520, 340);
    assert.equal(long.distance / short.distance, 4);
    assert.equal(long.durationMs / short.durationMs, 4);
});
