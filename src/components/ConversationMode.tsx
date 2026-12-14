import React, { useEffect, useState } from 'react';
import { NativeScrollEvent, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { Action, IconButton } from './Controls';
import { useConversation } from '../hooks/useConversation';
import { ListeningPulse } from './ListeningPulse';
import { StatusTicker } from './StatusTicker';
import { ListenView } from './ConversationViews';
import { SpeakerMode } from './SpeakerView';
import { FaceToFace } from './FaceToFace';
import { getLanguage } from '../config/languages';
import { ConversationView, SpeakerInput } from '../config/conversationModes';
import { PreferencesService } from '../services/preferencesService';

export type { ConversationView };

interface Props {
    selfLanguage: string; otherLanguage: string; onSetup: () => void;
    /** Listen translates them into your headphones; Speaker says your words aloud in their language; Face to face splits the screen. */
    view: ConversationView;
    /** Whether translations may play through the phone speaker. */
    speakerAllowed: boolean;
    /**
     * Starting or listening. Switching mode unmounts this component, which ends the conversation and loses
     * its transcript; on the S24 a few taps on the mode switch mid-session did exactly that, so the screen
     * locks mode and language controls while this is true.
     */
    onActiveChange?: (active: boolean) => void;
}

/** Whether the reader is effectively at the newest phrase. */
export function isFollowing(event: NativeScrollEvent, tolerance: number): boolean {
    const { contentOffset, contentSize, layoutMeasurement } = event;
    return contentSize.height - contentOffset.y - layoutMeasurement.height <= tolerance;
}

/**
 * Hands-free conversation. One control starts listening and nothing is tapped between
 * speakers. The screen is the conversation in the chosen view, one status line and
 * one button; everything else lives in Settings.
 */
export function ConversationMode(props: Props) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    // Speaker's hold to talk or open mic, kept between visits; read by the conversation at each start.
    const [speakerInput, setSpeakerInput] = useState<SpeakerInput>('hold');
    useEffect(() => { void PreferencesService.getSpeakerInput().then(setSpeakerInput); }, []);
    const chooseInput = (value: SpeakerInput) => { setSpeakerInput(value); void PreferencesService.setSpeakerInput(value); };
    const conversation = useConversation({ selfLanguage: props.selfLanguage, otherLanguage: props.otherLanguage, speakerAllowed: props.speakerAllowed, view: props.view, speakerInput });
    const running = conversation.listening || conversation.starting;
    const { onActiveChange } = props;
    useEffect(() => { onActiveChange?.(running); }, [running, onActiveChange]);
    // Unmounting always ends the conversation, so the lock must not outlive it.
    useEffect(() => () => onActiveChange?.(false), [onActiveChange]);

    if (!conversation.available) {
        return <View style={[styles.section, styles.centered]}>
            <Text accessibilityRole="header" style={styles.restingTitle}>Finish offline setup</Text>
            <Text style={styles.restingBody}>Download the speech files once. After that, no internet is needed.</Text>
            <Action label="Open offline setup" icon="arrow-forward" onPress={props.onSetup} />
        </View>;
    }

    // Face to face lays out its own controls on the line between the two halves.
    if (props.view === 'face') return <View style={styles.section}>
        <FaceToFace conversation={conversation} selfLanguage={props.selfLanguage} otherLanguage={props.otherLanguage}
            speakerAllowed={props.speakerAllowed} status={statusLine(conversation)} onSetup={props.onSetup} />
    </View>;

    // Speaker has its own controls: hold to talk or open mic.
    if (props.view === 'speaker') return <View style={styles.section}>
        <SpeakerMode conversation={conversation} selfLanguage={props.selfLanguage} otherLanguage={props.otherLanguage}
            status={statusLine(conversation)} onSetup={props.onSetup} input={speakerInput} onInput={chooseInput} />
    </View>;

    const active = conversation.listening || conversation.starting;
    const resting = !conversation.entries.length;
    const viewProps = { entries: conversation.entries, selfLanguage: props.selfLanguage, otherLanguage: props.otherLanguage, live: conversation.listening ? conversation.live : [] };

    return <View style={styles.section}>
        {resting ? <View style={styles.centered}>
            <Text style={styles.restingBody}>{restingText(props.view, active, props.selfLanguage, props.otherLanguage)}</Text>
        </View> : <ListenView {...viewProps} />}

        {!!conversation.error && <View style={styles.error}>
            <Text accessibilityRole="alert" style={styles.errorText}>{conversation.error}</Text>
            <IconButton label="Dismiss error" icon="close" onPress={conversation.dismissError} />
        </View>}

        {active && <View style={styles.status}>
            {conversation.listening && <ListeningPulse />}
            <StatusTicker text={statusLine(conversation)} style={styles.caption} />
        </View>}

        {conversation.error && <Action secondary label="Open settings" onPress={props.onSetup} />}
        {active
            ? <Action secondary label="End conversation" icon="stop" onPress={() => void conversation.stop()} />
            : <Action label="Start conversation" icon="mic-outline" onPress={() => void conversation.start()} />}
        {!resting && !active && <Action secondary label="Clear conversation" icon="trash-outline" onPress={conversation.clear} />}
    </View>;
}

/** Shown in place of a conversation when a chosen language has no speech recognition on the phone. */
export function TypeOnlyNotice({ notice, onType }: { notice: { title: string; body: string }; onType: () => void }) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    return <View style={[styles.section, styles.centered]}>
        <Text accessibilityRole="header" style={styles.restingTitle}>{notice.title}</Text>
        <Text style={styles.restingBody}>{notice.body}</Text>
        <Action label="Switch to Type" icon="keypad-outline" onPress={onType} />
    </View>;
}

function restingText(view: ConversationView, active: boolean, self: string, other: string): string {
    if (view === 'listen') {
        const from = getLanguage(other)?.name ?? other;
        const to = getLanguage(self)?.name ?? self;
        return active ? `Listening for ${from}.` : `Put your headphones in. ${from} around you becomes ${to} in your ears.`;
    }
    return active ? 'Speak naturally. Nobody takes a turn.' : 'Place the phone between you.';
}

type Conversation = ReturnType<typeof useConversation>;

/** One line of status while a session runs; the most actionable condition wins. */
function statusLine(c: Conversation): string {
    if (c.starting) return 'Getting ready…';
    // The phone sleeping ends the session, so it outranks anything about this moment's audio.
    if (!c.awake) return 'Screen will sleep and stop this · install the latest build';
    const input = c.input;
    if (input?.name === 'Test recording') return 'Playing the test conversation';
    if (input && !input.phoneMicrophone) return `Listening through ${input.name}, nearby voices may be quieter`;
    // Below about 7 dB over the room, recognition produced nothing at all on the S24, so say so rather than sit silent.
    if (c.quiet) return 'Too quiet to hear · move the phone closer to whoever is speaking';
    if (c.backlog > 0) return `Listening · ${c.backlog} waiting to be spoken`;
    return c.recording ? 'Listening · saving audio for replay' : 'Listening';
}

const createStyles = (t: AppTheme) => StyleSheet.create({
    section: { flex: 1, gap: t.spacing.md, paddingBottom: t.spacing.sm },
    centered: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: t.spacing.md, paddingHorizontal: t.spacing.md },
    restingTitle: { fontSize: t.typography.sizes.h1, letterSpacing: t.typography.tracking.display, color: t.colors.textPrimary, fontWeight: t.typography.weight.medium, textAlign: 'center' },
    restingBody: { fontSize: t.typography.sizes.body, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight, textAlign: 'center', maxWidth: t.layout.emptyMax },
    status: { minHeight: t.layout.touch, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: t.spacing.sm },
    grow: { flex: 1 },
    caption: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary },
    error: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, borderWidth: t.layout.stroke, borderColor: t.colors.error, borderRadius: t.borderRadius.md, paddingLeft: t.spacing.md },
    errorText: { flex: 1, fontSize: t.typography.sizes.small, color: t.colors.error, lineHeight: t.layout.lineHeight },
});
