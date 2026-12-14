import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { Action, IconButton } from './Controls';
import { ListeningPulse } from './ListeningPulse';
import { FaceHalf } from './FaceHalf';
import { useConversation } from '../hooks/useConversation';
import { Side } from '../services/faceLayout';
import { speakOnTable } from '../services/faceSpeech';
import { useFlat } from '../services/posture';
import { facePhrase, Request } from '../config/facePhrases';

interface Props {
    conversation: ReturnType<typeof useConversation>;
    selfLanguage: string; otherLanguage: string;
    speakerAllowed: boolean; onSpeakerAllowedChange: (value: boolean) => void;
    onSetup: () => void;
}

/** How long a quick request stays on the listener's half. */
const REQUEST_MS = 5000;

/**
 * Face to face: the phone lies between two people. The far half is turned to the other person, the near
 * half faces you, and each is a caption thread of the conversation. The halves stay the same size, since a
 * screen that resizes as people talk is hard to read. The controls sit on the line between the halves,
 * where both can reach them, and carry only the listening dot while all is well. Whose turn it is shows
 * as a glow along the reader's own edge (FaceHalf), where they are already looking. Lifting the phone shows only your half, upright; laying it down splits the screen again.
 */
export function FaceToFace(props: Props) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const { conversation, selfLanguage, otherLanguage } = props;
    const active = conversation.listening || conversation.starting;
    const live = conversation.listening ? conversation.live : [];
    const flat = useFlat(active);

    const [request, setRequest] = useState<{ to: Side; id: Request } | null>(null);
    useEffect(() => {
        if (!request) return;
        const timer = setTimeout(() => setRequest(null), REQUEST_MS);
        return () => clearTimeout(timer);
    }, [request]);
    const send = (from: Side, id: Request) => {
        const to: Side = from === 'self' ? 'other' : 'self';
        const language = to === 'self' ? selfLanguage : otherLanguage;
        setRequest({ to, id });
        void speakOnTable(facePhrase(id, language), language, props.speakerAllowed);
    };
    const requestFor = (side: Side) => request?.to === side ? facePhrase(request.id, side === 'self' ? selfLanguage : otherLanguage) : '';

    // Read at each line, so it can be switched mid-conversation. It lives here because only Face to face has a choice:
    // Listen never uses the phone speaker and Speaker always does.
    const speakerSwitch = <IconButton label="Play translations through the phone speaker" checked={props.speakerAllowed}
        icon={props.speakerAllowed ? 'volume-high-outline' : 'volume-mute-outline'} onPress={() => props.onSpeakerAllowedChange(!props.speakerAllowed)} />;

    const half = (side: Side) => <FaceHalf entries={conversation.entries} live={live} active={active} speakerAllowed={props.speakerAllowed}
        language={side === 'self' ? selfLanguage : otherLanguage} flipped={side === 'other'} tone={side === 'self' ? theme.colors.accent : theme.colors.counterpart}
        opening={side === 'other' ? facePhrase('intro', otherLanguage) : active ? 'Speak naturally. Nobody takes a turn.' : 'Place the phone between you.'}
        request={requestFor(side)} onRequest={id => send(side, id)} />;

    return <View style={styles.root}>
        {flat && half('other')}
        <View style={styles.strip}>
            {conversation.error ? <>
                <Text accessibilityRole="alert" numberOfLines={2} style={styles.error}>{conversation.error}</Text>
                <Action compact secondary label="Settings" onPress={props.onSetup} />
                <IconButton label="Dismiss error" icon="close" onPress={conversation.dismissError} />
            </> : conversation.starting ? <>
                {/* As in Listen and Speaker, the start button itself says the microphone is being opened. */}
                <View style={styles.grow}><Action disabled loading label="Getting ready…" onPress={() => undefined} /></View>
            </> : active ? <>
                <ListeningPulse />
                <View style={styles.grow} />
                {speakerSwitch}
                <Action compact secondary label="End" icon="stop" accessibilityLabel="End conversation" onPress={() => void conversation.stop()} />
            </> : <>
                <View style={styles.grow}><Action label="Start conversation" icon="mic-outline" onPress={() => void conversation.start()} /></View>
                {conversation.entries.length > 0 && <IconButton label="Clear conversation" icon="trash-outline" onPress={conversation.clear} />}
                {speakerSwitch}
            </>}
        </View>
        {half('self')}
    </View>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
    root: { flex: 1 },
    // The line between the halves: controls both people can reach, with no rules drawn.
    strip: { minHeight: t.layout.touch + t.spacing.md, flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.xs },
    grow: { flex: 1 },
    error: { flex: 1, fontSize: t.typography.sizes.small, color: t.colors.error, lineHeight: t.layout.lineHeight },
});
