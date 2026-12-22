import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { ReplyState } from '../services/replyControl';

/**
 * Listen's reply button: hold it, speak your own language, let go, and the phone says it aloud in theirs while
 * Listen carries on. A reply opened by a headphone tap shows here too, and one touch finishes it. Wide rather than round, so a thumb finds it without looking up from the table.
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
    const label = state.held ? `${state.tapped ? 'Tap' : 'Release'} to say it in ${language}` : state.working ? 'Getting your words…' : `Hold to reply in ${language}`;
    return <View style={styles.root}>
        {/* Press and hold; a screen reader's activate toggles instead, since it cannot hold. */}
        <Pressable accessibilityRole="button" accessibilityLabel={state.held ? `Replying. Activate to say it in ${language}` : label}
            accessibilityState={{ selected: state.held }} accessibilityActions={[{ name: 'activate' }]}
            onAccessibilityAction={() => onHold(!state.held)}
            onPressIn={() => onHold(true)} onPressOut={() => onHold(false)}
            // A thumb drifts while someone talks; leaving the button's edge must not cut the reply.
            pressRetentionOffset={DRIFT} style={[styles.button, state.held && styles.down]}>
            <Ionicons name={state.held ? 'mic' : 'mic-outline'} size={theme.typography.sizes.speech} color={state.held ? theme.colors.onAccent : theme.colors.accent} />
            <Text style={[styles.label, state.held && styles.labelDown]}>{label}</Text>
        </Pressable>
        {!!state.note && <Text style={styles.note} accessibilityLiveRegion="polite">{state.note}</Text>}
    </View>;
}

const DRIFT = 120;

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
