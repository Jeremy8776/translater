import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';

/**
 * A slow breathing dot, shown only while the microphone is open.
 *
 * A waveform would be more literal and worse: it invites the reader to watch the phone,
 * when the whole point is that they look at the person instead. This says "still here"
 * from the edge of vision and asks for nothing.
 */
export function ListeningPulse() {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const pulse = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        const loop = Animated.loop(Animated.sequence([
            Animated.timing(pulse, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
            Animated.timing(pulse, { toValue: 0, duration: 1400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        ]));
        loop.start();
        return () => loop.stop();
    }, [pulse]);

    return <View style={styles.wrap} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Animated.View style={[styles.halo, {
            opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] }),
            transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 2.6] }) }],
        }]} />
        <View style={styles.dot} />
    </View>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
    wrap: { width: t.spacing.md, height: t.spacing.md, alignItems: 'center', justifyContent: 'center' },
    halo: { position: 'absolute', width: t.spacing.sm, height: t.spacing.sm, borderRadius: t.borderRadius.round, backgroundColor: t.colors.accent },
    dot: { width: t.spacing.sm, height: t.spacing.sm, borderRadius: t.borderRadius.round, backgroundColor: t.colors.accent },
});
