import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { ReplyPhase, replyPhase, ReplyState } from '../services/replyControl';

/**
 * Listen's reply button: hold it, speak your own language, let go, and the phone says it aloud in theirs while
 * Listen carries on. A reply opened by a headphone tap shows here too: filled while the microphone is open, whoever
 * opened it, then what the phone is doing with the words. One touch finishes it early. Wide rather than round, so a
 * thumb finds it without looking up from the table.
 */
export function ReplyButton({ state, language, blocked, onHold }: {
    state: ReplyState; language: string; blocked: string; onHold: (down: boolean) => void;
}) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    // A button that disappears while held (End, an error) never gets its release.
    const latest = useRef(onHold);
    latest.current = onHold;
    useEffect(() => () => latest.current(false), []);

    if (blocked) return <Text style={styles.note}>{blocked}</Text>;
    const phase = replyPhase(state);
    const label = labels(language)[phase];
    const color = state.held ? theme.colors.onAccent : theme.colors.accent;
    // Said only when there is nothing more pressing to say.
    const note = state.note || (phase === 'open' ? `Stop speaking and it is said in ${language}. Tap to finish sooner.` : '');
    return <View style={styles.root}>
        {/* Press and hold; a screen reader's activate toggles instead, since it cannot hold. */}
        <Pressable accessibilityRole="button" accessibilityLabel={state.held ? `Microphone open. Activate to say it in ${language}` : label}
            accessibilityState={{ selected: state.held, busy: phase === 'working' || phase === 'saying' }} accessibilityActions={[{ name: 'activate' }]}
            onAccessibilityAction={() => onHold(!state.held)}
            onPressIn={() => onHold(true)} onPressOut={() => onHold(false)}
            // A thumb drifts while someone talks; leaving the button's edge must not cut the reply.
            pressRetentionOffset={DRIFT} style={[styles.button, state.held && styles.down]}>
            {phase === 'working' ? <ActivityIndicator color={color} /> : <Ionicons name={ICONS[phase]} size={theme.typography.sizes.speech} color={color} />}
            <Text style={[styles.label, state.held && styles.labelDown]}>{label}</Text>
        </Pressable>
        {!!note && <Text style={styles.note} accessibilityLiveRegion="polite">{note}</Text>}
    </View>;
}

const DRIFT = 120;

const ICONS = { open: 'mic', held: 'mic', saying: 'volume-high', resting: 'mic-outline' } as const;

const labels = (language: string): Record<ReplyPhase, string> => ({
    open: 'Microphone open, speak now',
    held: `Release to say it in ${language}`,
    working: 'Getting your words…',
    saying: `Saying it in ${language}…`,
    resting: `Hold to reply in ${language}`,
});

const createStyles = (t: AppTheme) => StyleSheet.create({
    root: { gap: t.spacing.xs },
    button: {
        minHeight: t.layout.touch * 1.75, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: t.spacing.sm,
        borderRadius: t.borderRadius.md, borderWidth: t.layout.stroke * 2, borderColor: t.colors.accent, backgroundColor: t.colors.accentSoft,
    },
    down: { backgroundColor: t.colors.accent },
    label: { fontSize: t.typography.sizes.body, color: t.colors.accent },
    labelDown: { color: t.colors.onAccent },
    note: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, textAlign: 'center', lineHeight: t.layout.lineHeight },
});
