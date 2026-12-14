import React, { useRef } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { ConversationEntry } from '../services/conversationSession';
import { LiveLine } from '../services/liveCaption';
import { getLanguage } from '../config/languages';
import { shownDirection } from '../services/speakerLock';

interface Props {
    entries: ConversationEntry[]; selfLanguage: string; otherLanguage: string;
    live: LiveLine[];
    /** Shown in the body before anything has been said. */
    empty: string;
}

const name = (id: string) => getLanguage(id)?.name ?? id;

/**
 * Speaker: the phone talks for you. It must not look like Listen, which is plain text for your own eyes.
 * A banner names the direction (fixed by the first language you speak), and each line is a card of what
 * the phone said aloud, the translation large beside a speaker icon, with your words small above it.
 * Live captions in the opposite language are the phone hearing itself, so they are never shown.
 */
export function SpeakerView(props: Props) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const list = useRef<ScrollView>(null);
    const direction = shownDirection(props.entries.filter(entry => entry.status !== 'failed'));
    const lines = direction ? props.entries.filter(entry => entry.status !== 'failed') : [];
    const live = props.live.filter(line => !direction || line.from === direction.from);
    const speaking = live.map(line => line.text).filter(Boolean).join(' ');
    const forming = live.map(line => line.translated).filter(Boolean).join(' ');
    return <View style={styles.root}>
        <View style={styles.banner} accessibilityRole="header">
            <Ionicons name="megaphone-outline" size={theme.layout.icon} color={theme.colors.onAccent} />
            <Text style={styles.bannerText}>{direction
                ? `${name(direction.from)} → ${name(direction.to)}`
                : `Speak ${name(props.selfLanguage)} or ${name(props.otherLanguage)}`}</Text>
        </View>
        <ScrollView ref={list} style={styles.history} contentContainerStyle={styles.body} onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}>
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
            {!lines.length && !speaking && <Text style={styles.empty}>{props.empty}</Text>}
            {!!speaking && <View style={[styles.card, styles.cardForming]} accessibilityLiveRegion="polite">
                <Text style={[styles.said, styles.saidLive]}>{speaking}</Text>
                <Text style={[styles.spoken, styles.spokenForming]}>{forming ? `${forming} …` : '…'}</Text>
            </View>}
        </ScrollView>
    </View>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
    root: { flex: 1, gap: t.spacing.md },
    banner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: t.spacing.sm, alignSelf: 'center', backgroundColor: t.colors.accent, borderRadius: t.borderRadius.round, paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.lg },
    bannerText: { fontSize: t.typography.sizes.body, fontWeight: t.typography.weight.medium, color: t.colors.onAccent, letterSpacing: t.typography.tracking.label },
    history: { flex: 1 },
    body: { flexGrow: 1, gap: t.spacing.md, paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.md },
    // Cards sit to the right, as messages you sent, which Listen's plain lines never do.
    card: { alignSelf: 'flex-end', maxWidth: '94%', gap: t.spacing.sm, padding: t.spacing.md, borderRadius: t.borderRadius.lg, backgroundColor: t.colors.surface, borderWidth: t.layout.stroke, borderColor: t.colors.border },
    cardLatest: { backgroundColor: t.colors.accentSoft, borderColor: t.colors.accent },
    cardForming: { borderStyle: 'dashed', borderColor: t.colors.accent },
    empty: { flex: 1, textAlignVertical: 'center', textAlign: 'center', fontSize: t.typography.sizes.body, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight, paddingTop: t.spacing.xxl },
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: t.spacing.sm },
    said: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight },
    saidLive: { color: t.colors.accent },
    spoken: { flexShrink: 1, fontSize: t.typography.sizes.speech, letterSpacing: t.typography.tracking.lead, lineHeight: Math.round(t.typography.sizes.speech * 1.4), color: t.colors.textPrimary },
    spokenEarlier: { color: t.colors.textSecondary },
    spokenForming: { color: t.colors.accent, opacity: 0.8 },
});
