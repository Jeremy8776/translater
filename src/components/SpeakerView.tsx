import React, { useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { Action, Busy, EmptyState, ErrorNote, IconButton } from './Controls';
import { Chips } from './SettingsParts';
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
    // Before anything is said the empty line names both languages, so no heading repeats it.
    const heading = direction && !(hold && c.held && !speaking) ? `${name(direction.from)} → ${name(direction.to)}` : '';
    const cleared = !running && !!c.entries.length;
    const clear = cleared ? <IconButton label="Clear conversation" icon="trash-outline" onPress={c.clear} /> : null;
    return <View style={styles.root}>
        <View style={styles.inputs}>
            <Chips label="How you speak" value={input} onChange={onInput} disabled={running}
                options={INPUTS.map(item => ({ value: item.id, label: item.label, hint: item.hint }))} />
        </View>
        {!!heading && <Text style={styles.heading}>{heading}</Text>}

        <ScrollView ref={list} style={styles.history} contentContainerStyle={styles.body} onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}>
            {!lines.length && !speaking && <EmptyState icon="megaphone-outline" body={hold
                ? `Hold the button and speak ${either}. The phone says it aloud in the other language.`
                : `Start, then speak ${either}. The phone says it aloud in the other language.`} />}
            {lines.map((entry, index) => {
                const latest = index === lines.length - 1 && !speaking;
                return <View key={entry.id} style={[styles.card, latest && styles.cardLatest]}>
                    <Text style={styles.said}>{entry.original}</Text>
                    {entry.status === 'complete'
                        ? <Text style={[styles.spoken, !latest && styles.spokenEarlier]}>{entry.translated}</Text>
                        : <Text style={styles.pending}>Translating…</Text>}
                </View>;
            })}
            {!!speaking && <View style={[styles.card, styles.cardForming]} accessibilityLiveRegion="polite">
                <Text style={[styles.said, styles.saidLive]}>{speaking}</Text>
                <Text style={[styles.spoken, styles.spokenForming]}>{forming ? `${forming} …` : '…'}</Text>
            </View>}
        </ScrollView>

        {!!c.error && <ErrorNote message={c.error} onDismiss={c.dismissError} action="Settings" onAction={onSetup} />}

        {hold ? <View style={styles.holdArea}>
            {/* Press and hold; a screen reader's activate toggles instead, since it cannot hold. */}
            <Pressable accessibilityRole="button" accessibilityLabel={c.held ? 'Speaking. Activate to finish' : 'Hold to talk'}
                accessibilityState={{ selected: c.held }} accessibilityActions={[{ name: 'activate' }]}
                onAccessibilityAction={() => c.hold(!c.held)}
                onPressIn={() => c.hold(true)} onPressOut={() => c.hold(false)}
                style={({ pressed }) => [styles.hold, (c.held || pressed) && styles.holdDown]}>
                <Ionicons name={c.held ? 'mic' : 'mic-outline'} size={HOLD / 3} color={c.held ? theme.colors.onAccent : theme.colors.accent} />
            </Pressable>
            {/* Fixed height, so the spinner and the caption swap without moving the button. */}
            <View style={styles.footer}>{c.starting ? <Busy label="Getting ready…" />
                : <Text style={styles.caption}>{c.held ? 'Release to finish' : c.listening ? status : 'Hold to talk'}</Text>}</View>
            {/* The microphone stays open between presses; End closes it. A fixed-height row keeps the button still. */}
            <View style={styles.footer}>
                {running && !c.held
                    ? <Action compact secondary label="End" icon="stop" accessibilityLabel="End conversation" onPress={() => void c.stop()} />
                    : clear}
            </View>
        </View> : <>
            {c.listening && <StatusTicker text={status} style={styles.caption} />}
            {/* One row, as in Listen and Face to face: the main action, and Clear beside it once there is something to clear. */}
            <View style={styles.controls}>
                <View style={styles.grow}>{c.starting
                    ? <Action disabled loading label="Getting ready…" onPress={() => undefined} />
                    : running ? <Action secondary label="End conversation" icon="stop" onPress={() => void c.stop()} />
                    : <Action label="Start conversation" icon="mic-outline" onPress={() => void c.start()} />}</View>
                {clear}
            </View>
        </>}
    </View>;
}

const HOLD = 120;

const createStyles = (t: AppTheme) => StyleSheet.create({
    root: { flex: 1, gap: t.spacing.sm, paddingBottom: t.spacing.sm },
    // Centred: the chips size to their labels rather than stretching across the screen.
    inputs: { alignItems: 'center' },
    heading: { textAlign: 'center', fontSize: t.typography.sizes.small, color: t.colors.textSecondary, letterSpacing: t.typography.tracking.label },
    history: { flex: 1 },
    body: { flexGrow: 1, justifyContent: 'flex-end', gap: t.spacing.sm, paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.md },
    // What the phone said: earlier lines plain and quiet, the newest in a soft accent card.
    card: { gap: t.spacing.xs, paddingVertical: t.spacing.sm, paddingHorizontal: t.spacing.md, borderRadius: t.borderRadius.lg },
    cardLatest: { backgroundColor: t.colors.accentSoft },
    cardForming: { borderWidth: t.layout.stroke, borderStyle: 'dashed', borderColor: t.colors.accent },
    said: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight },
    saidLive: { color: t.colors.accent },
    spoken: { fontSize: t.typography.sizes.speech, letterSpacing: t.typography.tracking.lead, lineHeight: Math.round(t.typography.sizes.speech * 1.4), color: t.colors.textPrimary },
    spokenEarlier: { fontSize: t.typography.sizes.lead, lineHeight: Math.round(t.typography.sizes.lead * 1.4), color: t.colors.textSecondary },
    pending: { fontSize: t.typography.sizes.body, lineHeight: t.layout.lineHeight, color: t.colors.textSecondary },
    spokenForming: { color: t.colors.accent, opacity: t.opacity.live },
    caption: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, textAlign: 'center' },
    controls: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm },
    grow: { flex: 1 },
    footer: { minHeight: t.layout.touch, justifyContent: 'center' },
    holdArea: { alignItems: 'center', gap: t.spacing.sm, paddingTop: t.spacing.sm },
    hold: { width: HOLD, height: HOLD, borderRadius: HOLD / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.accentSoft, borderWidth: t.layout.stroke * 2, borderColor: t.colors.accent },
    // Pressed in slightly, like a real button, rather than swelling.
    holdDown: { backgroundColor: t.colors.accent, transform: [{ scale: 0.97 }] },
});
