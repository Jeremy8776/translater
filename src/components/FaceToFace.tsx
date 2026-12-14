import React, { useEffect, useRef, useState } from 'react';
import { LayoutAnimation, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { Action, IconButton } from './Controls';
import { ListeningPulse } from './ListeningPulse';
import { StatusTicker } from './StatusTicker';
import { FaceHalf } from './FaceHalf';
import { useConversation } from '../hooks/useConversation';
import { halfWeights, readingSide, Side, speakingSide } from '../services/faceLayout';
import { speakOnTable } from '../services/faceSpeech';
import { useFlat } from '../services/posture';
import { facePhrase, Request } from '../config/facePhrases';

interface Props {
    conversation: ReturnType<typeof useConversation>;
    selfLanguage: string; otherLanguage: string;
    speakerAllowed: boolean;
    /** One line of status while running, worded by ConversationMode. */
    status: string;
    onSetup: () => void;
}

/** How long a quick request stays on the listener's half. */
const REQUEST_MS = 5000;

/**
 * Face to face: the phone lies between two people. The far half is turned to the other person, the near
 * half faces you, and each reads like subtitles. The controls sit on the line between the halves, where
 * both can reach them, and that line leans towards whoever is talking. The half with the next sentence to
 * read grows. Lifting the phone shows only your half, upright; laying it down splits the screen again.
 */
export function FaceToFace(props: Props) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const { conversation, selfLanguage, otherLanguage } = props;
    const active = conversation.listening || conversation.starting;
    const live = conversation.listening ? conversation.live : [];
    const flat = useFlat(active);
    const speaking = speakingSide(live, selfLanguage, otherLanguage);
    const reading = active && flat ? readingSide(conversation.entries, live, selfLanguage, otherLanguage) : null;
    const weights = halfWeights(reading);

    // The halves glide to their new sizes rather than jump, so the reader's eye is not thrown.
    const lastLayout = useRef(`${reading}${flat}`);
    if (lastLayout.current !== `${reading}${flat}`) {
        lastLayout.current = `${reading}${flat}`;
        LayoutAnimation.configureNext(LayoutAnimation.create(260, 'easeInEaseOut', 'scaleXY'));
    }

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

    const half = (side: Side) => <FaceHalf entries={conversation.entries} live={live} active={active} speakerAllowed={props.speakerAllowed}
        language={side === 'self' ? selfLanguage : otherLanguage} flipped={side === 'other'} weight={weights[side]} reading={reading === null || reading === side}
        opening={side === 'other' ? facePhrase('intro', otherLanguage) : active ? 'Speak naturally. Nobody takes a turn.' : 'Place the phone between you.'}
        request={requestFor(side)} onRequest={id => send(side, id)} />;

    return <View style={styles.root}>
        {flat && half('other')}
        <View style={[styles.strip, speaking === 'other' && styles.towardsOther, speaking === 'self' && styles.towardsSelf]}>
            {conversation.error ? <>
                <Text accessibilityRole="alert" numberOfLines={2} style={styles.error}>{conversation.error}</Text>
                <Action compact secondary label="Settings" onPress={props.onSetup} />
                <IconButton label="Dismiss error" icon="close" onPress={conversation.dismissError} />
            </> : active ? <>
                {speaking ? <Ionicons accessibilityLabel={speaking === 'self' ? 'You are speaking' : 'They are speaking'} name={speaking === 'self' ? 'chevron-down' : 'chevron-up'}
                    size={theme.layout.icon} color={speaking === 'self' ? theme.colors.accent : theme.colors.counterpart} /> : conversation.listening ? <ListeningPulse /> : null}
                <View style={styles.grow}><StatusTicker text={props.status} style={styles.caption} /></View>
                <Action compact secondary label="End" icon="stop" accessibilityLabel="End conversation" onPress={() => void conversation.stop()} />
            </> : <>
                <View style={styles.grow}><Action label="Start conversation" icon="mic-outline" onPress={() => void conversation.start()} /></View>
                {conversation.entries.length > 0 && <IconButton label="Clear conversation" icon="trash-outline" onPress={conversation.clear} />}
            </>}
        </View>
        {half('self')}
    </View>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
    root: { flex: 1 },
    // The line between the halves: controls both people can reach, edged by hairlines that light on the talker's side.
    strip: { minHeight: t.layout.touch + t.spacing.md, flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.xs,
        borderTopWidth: 2, borderBottomWidth: 2, borderTopColor: t.colors.border, borderBottomColor: t.colors.border },
    towardsOther: { borderTopColor: t.colors.counterpart },
    towardsSelf: { borderBottomColor: t.colors.accent },
    grow: { flex: 1 },
    caption: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary },
    error: { flex: 1, fontSize: t.typography.sizes.small, color: t.colors.error, lineHeight: t.layout.lineHeight },
});
