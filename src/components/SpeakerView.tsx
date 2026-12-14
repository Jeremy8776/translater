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
import { SpeakerInput } from '../config/conversationModes';

type Conversation = ReturnType<typeof useConversation>;

interface Props {
    conversation: Conversation; selfLanguage: string; otherLanguage: string;
    status: string; onSetup: () => void;
    input: SpeakerInput; onInput: (input: SpeakerInput) => void;
}

const name = (id: string) => getLanguage(id)?.name ?? id;
/** Holding to talk, the newest lines only: the button is the screen, not a transcript. */
const SHOWN = 3;
const INPUTS: { id: SpeakerInput; label: string; hint: string }[] = [
    { id: 'hold', label: 'Hold to talk', hint: 'Hold the button while you speak' },
    { id: 'open', label: 'Open mic', hint: 'Hands-free: the first language you speak is kept until you end' },
];

/**
 * Speaker: the phone talks for you. Two ways to use it, chosen at the top: hold to talk (a walkie-talkie
 * button; each press may be in either language) or open mic (hands-free; the first language heard is kept
 * until the conversation ends). Each phrase is said aloud in the other language as soon as it is ready.
 * Above the controls, cards of what the phone said; Listen has neither the switch nor the cards.
 */
export function SpeakerMode({ conversation: c, selfLanguage, otherLanguage, status, onSetup, input, onInput }: Props) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const list = useRef<ScrollView>(null);
    const hold = input === 'hold';
    const running = c.listening || c.starting;
    const said = c.entries.filter(entry => entry.status !== 'failed');
    const direction = shownDirection(said);
    const lines = hold ? said.slice(-SHOWN) : said;
    // Captions in the opposite language are the phone hearing itself; holding to talk, nothing counts while up.
    const live = c.listening && (!hold || c.held) ? c.live.filter(line => !direction || line.from === direction.from) : [];
    const speaking = live.map(line => line.text).filter(Boolean).join(' ');
    const forming = live.map(line => line.translated).filter(Boolean).join(' ');
    const either = `${name(selfLanguage)} or ${name(otherLanguage)}`;
    // Holding to talk, each press chooses again, so the last direction is only shown between presses.
    const heading = direction && !(hold && c.held && !speaking) ? `${name(direction.from)} → ${name(direction.to)}` : either;
    return <View style={styles.root}>
        <View style={styles.inputs} accessibilityRole="radiogroup">
            {INPUTS.map(item => {
                const chosen = item.id === input;
                return <Pressable key={item.id} accessibilityRole="radio" accessibilityLabel={`${item.label}. ${item.hint}`}
                    accessibilityState={{ checked: chosen, disabled: running }} disabled={running} onPress={() => onInput(item.id)}
                    style={[styles.input, chosen && styles.inputChosen, running && !chosen && styles.inputDisabled]}>
                    <Text style={[styles.inputText, chosen && styles.inputTextChosen]}>{item.label}</Text>
                </Pressable>;
            })}
        </View>
        <Text style={styles.heading}>{heading}</Text>

        <ScrollView ref={list} style={styles.history} contentContainerStyle={styles.body} onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}>
            {!lines.length && !speaking && <Text style={styles.empty}>{hold
                ? `Hold the button and speak ${either}. The phone says it aloud in the other language as you go.`
                : `Start, then speak ${either}. The phone says it aloud in the other language as you go.`}</Text>}
            {lines.map((entry, index) => {
                const latest = index === lines.length - 1 && !speaking;
                return <View key={entry.id} style={[styles.card, latest && styles.cardLatest]}>
                    <Text style={styles.said}>{entry.original}</Text>
                    <Text style={[styles.spoken, !latest && styles.spokenEarlier]}>{entry.status === 'complete' ? entry.translated : '…'}</Text>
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

        {hold ? <View style={styles.holdArea}>
            {/* Press and hold; a screen reader's activate toggles instead, since it cannot hold. */}
            <Pressable accessibilityRole="button" accessibilityLabel={c.held ? 'Speaking. Activate to finish' : 'Hold to talk'}
                accessibilityState={{ selected: c.held }} accessibilityActions={[{ name: 'activate' }]}
                onAccessibilityAction={() => c.hold(!c.held)}
                onPressIn={() => c.hold(true)} onPressOut={() => c.hold(false)}
                style={({ pressed }) => [styles.hold, (c.held || pressed) && styles.holdDown]}>
                <Ionicons name={c.held ? 'mic' : 'mic-outline'} size={40} color={c.held ? theme.colors.onAccent : theme.colors.accent} />
            </Pressable>
            <Text style={styles.caption}>{c.held ? (c.listening ? 'Release to finish' : 'Getting ready…') : running ? status : 'Hold to talk'}</Text>
            {running && !c.held && <Pressable accessibilityRole="button" onPress={() => void c.stop()} hitSlop={12}>
                <Text style={styles.link}>Turn microphone off</Text>
            </Pressable>}
        </View> : <>
            {running && <StatusTicker text={status} style={styles.caption} />}
            {running
                ? <Action secondary label="End" icon="stop" onPress={() => void c.stop()} />
                : <Action label="Start" icon="mic-outline" onPress={() => void c.start()} />}
        </>}
        {!running && !!c.entries.length && <Pressable accessibilityRole="button" onPress={c.clear} hitSlop={12}>
            <Text style={styles.link}>Clear conversation</Text>
        </Pressable>}
    </View>;
}

const HOLD = 120;

const createStyles = (t: AppTheme) => StyleSheet.create({
    root: { flex: 1, gap: t.spacing.sm, paddingBottom: t.spacing.sm },
    inputs: { flexDirection: 'row', alignSelf: 'center', padding: t.spacing.xs, gap: t.spacing.xs, borderRadius: t.borderRadius.round, backgroundColor: t.colors.transparentBlack },
    input: { minHeight: 40, justifyContent: 'center', paddingHorizontal: t.spacing.md, borderRadius: t.borderRadius.round },
    inputChosen: { backgroundColor: t.colors.surface },
    inputDisabled: { opacity: t.opacity.disabled },
    inputText: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, fontWeight: t.typography.weight.medium },
    inputTextChosen: { color: t.colors.accent },
    heading: { textAlign: 'center', fontSize: t.typography.sizes.small, color: t.colors.textSecondary, letterSpacing: t.typography.tracking.label },
    history: { flex: 1 },
    body: { flexGrow: 1, justifyContent: 'flex-end', gap: t.spacing.sm, paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.md },
    empty: { textAlign: 'center', alignSelf: 'center', maxWidth: t.layout.emptyMax, fontSize: t.typography.sizes.body, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight, paddingBottom: t.spacing.xl },
    // What the phone said: earlier lines plain and quiet, the newest in a soft accent card.
    card: { gap: t.spacing.xs, paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.md, borderRadius: t.borderRadius.lg },
    cardLatest: { backgroundColor: t.colors.accentSoft },
    cardForming: { borderWidth: t.layout.stroke, borderStyle: 'dashed', borderColor: t.colors.accent },
    said: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight },
    saidLive: { color: t.colors.accent },
    spoken: { fontSize: t.typography.sizes.speech, letterSpacing: t.typography.tracking.lead, lineHeight: Math.round(t.typography.sizes.speech * 1.4), color: t.colors.textPrimary },
    spokenEarlier: { fontSize: t.typography.sizes.lead, lineHeight: Math.round(t.typography.sizes.lead * 1.4), color: t.colors.textSecondary },
    spokenForming: { color: t.colors.accent, opacity: 0.8 },
    caption: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, textAlign: 'center' },
    link: { fontSize: t.typography.sizes.small, color: t.colors.accent, textAlign: 'center', paddingVertical: t.spacing.xs },
    error: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, borderWidth: t.layout.stroke, borderColor: t.colors.error, borderRadius: t.borderRadius.md, paddingLeft: t.spacing.md },
    errorText: { flex: 1, fontSize: t.typography.sizes.small, color: t.colors.error, lineHeight: t.layout.lineHeight },
    holdArea: { alignItems: 'center', gap: t.spacing.sm, paddingTop: t.spacing.sm },
    hold: { width: HOLD, height: HOLD, borderRadius: HOLD / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.accentSoft, borderWidth: 2, borderColor: t.colors.accent },
    holdDown: { backgroundColor: t.colors.accent, transform: [{ scale: 1.06 }] },
});
