import React, { useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { Action, IconButton } from './Controls';
import { StatusTicker } from './StatusTicker';
import { useConversation } from '../hooks/useConversation';
import { getLanguage } from '../config/languages';
import { shownDirection } from '../services/speakerLock';

type Conversation = ReturnType<typeof useConversation>;

interface Props {
    conversation: Conversation; selfLanguage: string; otherLanguage: string;
    status: string; onSetup: () => void;
}

const name = (id: string) => getLanguage(id)?.name ?? id;
/** The newest lines only: Speaker is a button, not a transcript to read back. */
const SHOWN = 3;

/**
 * Speaker: the phone talks for you, like a walkie-talkie. One large button: hold it and speak English or
 * Chinese, and each phrase is said aloud in the other language as soon as it is ready; let go to end the
 * sentence at once. Above it, the last few things the phone said. Listen, by contrast, is a hands-free
 * transcript with no button.
 */
export function SpeakerMode({ conversation: c, selfLanguage, otherLanguage, status, onSetup }: Props) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const list = useRef<ScrollView>(null);
    const said = c.entries.filter(entry => entry.status !== 'failed');
    const direction = shownDirection(said);
    const lines = said.slice(-SHOWN);
    // Captions in the opposite language are the phone hearing itself, and nothing counts while the button is up.
    const live = c.held && c.listening ? c.live.filter(line => !direction || line.from === direction.from) : [];
    const speaking = live.map(line => line.text).filter(Boolean).join(' ');
    const forming = live.map(line => line.translated).filter(Boolean).join(' ');
    const running = c.listening || c.starting;
    const label = c.held ? (c.listening ? 'Release to finish' : 'Getting ready…') : 'Hold to speak';
    return <View style={styles.root}>
        <View style={styles.banner}>
            <Ionicons name="megaphone-outline" size={theme.layout.icon} color={theme.colors.onAccent} />
            <Text style={styles.bannerText}>{c.held && direction && !speaking
                ? `Speak ${name(selfLanguage)} or ${name(otherLanguage)}`
                : direction ? `${name(direction.from)} → ${name(direction.to)}` : `Speak ${name(selfLanguage)} or ${name(otherLanguage)}`}</Text>
        </View>
        <ScrollView ref={list} style={styles.history} contentContainerStyle={styles.body} onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}>
            {!lines.length && !speaking && <Text style={styles.empty}>Hold the button and speak. The phone says it aloud in the other language as you go.</Text>}
            {lines.map((entry, index) => {
                const latest = index === lines.length - 1 && !speaking;
                return <View key={entry.id} style={[styles.card, latest && styles.cardLatest]}>
                    <Text style={styles.said}>{entry.original}</Text>
                    <View style={styles.row}>
                        <Ionicons name="volume-high" size={theme.layout.icon} color={latest ? theme.colors.accent : theme.colors.textSecondary} />
                        <Text style={[styles.spoken, !latest && styles.spokenEarlier]}>{entry.status === 'complete' ? entry.translated : '…'}</Text>
                    </View>
                </View>;
            })}
            {!!speaking && <View style={[styles.card, styles.cardForming]} accessibilityLiveRegion="polite">
                <Text style={[styles.said, styles.saidLive]}>{speaking}</Text>
                <Text style={[styles.spoken, styles.spokenForming]}>{forming ? `${forming} …` : '…'}</Text>
            </View>}
        </ScrollView>

        {!!c.error && <View style={styles.error}>
            <Text accessibilityRole="alert" style={styles.errorText}>{c.error}</Text>
            <IconButton label="Dismiss error" icon="close" onPress={c.dismissError} />
        </View>}
        {c.error && <Action secondary label="Open settings" onPress={onSetup} />}
        {running && <StatusTicker text={status} style={styles.caption} />}

        {/* Press and hold; a screen reader's activate toggles instead, since it cannot hold. */}
        <View style={styles.holdArea}>
            <Pressable accessibilityRole="button" accessibilityLabel={c.held ? 'Speaking. Activate to finish' : 'Hold to speak'}
                accessibilityState={{ selected: c.held }} accessibilityActions={[{ name: 'activate' }]}
                onAccessibilityAction={() => c.hold(!c.held)}
                onPressIn={() => c.hold(true)} onPressOut={() => c.hold(false)}
                style={({ pressed }) => [styles.hold, (c.held || pressed) && styles.holdDown]}>
                <Ionicons name={c.held ? 'mic' : 'mic-outline'} size={44} color={c.held ? theme.colors.onAccent : theme.colors.accent} />
                <Text style={[styles.holdText, c.held && styles.holdTextDown]}>{label}</Text>
            </Pressable>
        </View>
        {running && !c.held && <Action secondary label="Close microphone" icon="stop" onPress={() => void c.stop()} />}
        {!running && !!c.entries.length && <Action secondary label="Clear conversation" icon="trash-outline" onPress={c.clear} />}
    </View>;
}

const HOLD = 168;

const createStyles = (t: AppTheme) => StyleSheet.create({
    root: { flex: 1, gap: t.spacing.md, paddingBottom: t.spacing.sm },
    banner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: t.spacing.sm, alignSelf: 'center', backgroundColor: t.colors.accent, borderRadius: t.borderRadius.round, paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.lg },
    bannerText: { fontSize: t.typography.sizes.body, fontWeight: t.typography.weight.medium, color: t.colors.onAccent, letterSpacing: t.typography.tracking.label },
    history: { flex: 1 },
    body: { flexGrow: 1, justifyContent: 'flex-end', gap: t.spacing.md, paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.md },
    empty: { textAlign: 'center', fontSize: t.typography.sizes.body, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight, paddingBottom: t.spacing.xl },
    // Cards sit to the right, as messages you sent, which Listen's plain lines never do.
    card: { alignSelf: 'flex-end', maxWidth: '94%', gap: t.spacing.sm, padding: t.spacing.md, borderRadius: t.borderRadius.lg, backgroundColor: t.colors.surface, borderWidth: t.layout.stroke, borderColor: t.colors.border },
    cardLatest: { backgroundColor: t.colors.accentSoft, borderColor: t.colors.accent },
    cardForming: { borderStyle: 'dashed', borderColor: t.colors.accent },
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: t.spacing.sm },
    said: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight },
    saidLive: { color: t.colors.accent },
    spoken: { flexShrink: 1, fontSize: t.typography.sizes.speech, letterSpacing: t.typography.tracking.lead, lineHeight: Math.round(t.typography.sizes.speech * 1.4), color: t.colors.textPrimary },
    spokenEarlier: { color: t.colors.textSecondary },
    spokenForming: { color: t.colors.accent, opacity: 0.8 },
    caption: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, textAlign: 'center' },
    error: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, borderWidth: t.layout.stroke, borderColor: t.colors.error, borderRadius: t.borderRadius.md, paddingLeft: t.spacing.md },
    errorText: { flex: 1, fontSize: t.typography.sizes.small, color: t.colors.error, lineHeight: t.layout.lineHeight },
    holdArea: { alignItems: 'center', paddingVertical: t.spacing.sm },
    hold: { width: HOLD, height: HOLD, borderRadius: HOLD / 2, alignItems: 'center', justifyContent: 'center', gap: t.spacing.xs, backgroundColor: t.colors.accentSoft, borderWidth: 2, borderColor: t.colors.accent },
    holdDown: { backgroundColor: t.colors.accent, transform: [{ scale: 1.06 }] },
    holdText: { fontSize: t.typography.sizes.body, fontWeight: t.typography.weight.medium, color: t.colors.accent },
    holdTextDown: { color: t.colors.onAccent },
});
