import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, ScrollView, StyleProp, StyleSheet, Text, TextStyle } from 'react-native';

/**
 * One line of status that scrolls itself, right to left, when it will not fit.
 *
 * The room-too-quiet line is why: it names the problem and then says what to do about it, and
 * the half being cut off was the half worth reading. Wrapping to a second line was the other
 * option and is worse, because the conversation above would shift every time the status
 * changed, on a screen someone is reading at a glance.
 *
 * Measurement is the whole trick. A horizontal ScrollView does not constrain its content to the
 * viewport, so the text lays out at its true single-line width and onContentSizeChange reports
 * it. The same text inside an ordinary clipped View reports the truncated width, which cannot
 * tell you how far there is to travel.
 *
 * It holds at each end rather than crawling continuously: the start of the message is the part
 * that says what is wrong, and it should be readable without waiting for a cycle to come round.
 */

/** Pixels a second. Faster reads as agitation on a line that is already bad news. */
const SPEED = 45;
/** Long enough to read either end before it moves. */
const HOLD_MS = 1400;
/** Below this, the tail is a rounding error and moving the line would be noise. */
const SLACK = 4;

/** How far the line must travel and how long that takes; 0 distance means it fits and stays still. */
export function tickerTravel(content: number, box: number): { distance: number; durationMs: number } {
    const overflow = Math.round(content - box);
    if (!(overflow > SLACK)) return { distance: 0, durationMs: 0 };
    return { distance: overflow, durationMs: Math.round((overflow / SPEED) * 1000) };
}

export function StatusTicker({ text, style }: { text: string; style?: StyleProp<TextStyle> }) {
    const [box, setBox] = useState(0);
    const [content, setContent] = useState(0);
    const shift = useRef(new Animated.Value(0)).current;
    const { distance, durationMs } = tickerTravel(content, box);

    useEffect(() => {
        shift.setValue(0);
        if (!distance) return;
        const loop = Animated.loop(Animated.sequence([
            Animated.delay(HOLD_MS),
            Animated.timing(shift, { toValue: -distance, duration: durationMs, easing: Easing.linear, useNativeDriver: true }),
            Animated.delay(HOLD_MS),
            Animated.timing(shift, { toValue: 0, duration: 0, useNativeDriver: true }),
        ]));
        loop.start();
        // A new message starts again from its own beginning rather than mid-travel.
        return () => { loop.stop(); shift.setValue(0); };
    }, [shift, distance, durationMs, text]);

    return <ScrollView
        horizontal scrollEnabled={false} showsHorizontalScrollIndicator={false}
        style={styles.box} contentContainerStyle={styles.content}
        onLayout={event => setBox(event.nativeEvent.layout.width)}
        onContentSizeChange={width => setContent(width)}
    >
        <Animated.View style={{ transform: [{ translateX: shift }] }}>
            <Text numberOfLines={1} style={style}>{text}</Text>
        </Animated.View>
    </ScrollView>;
}

const styles = StyleSheet.create({
    box: { flex: 1 },
    // flexGrow keeps a short line centred exactly where the plain text used to sit.
    content: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
});
