import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { ConversationEntry } from '../services/conversationSession';
import { LiveLine } from '../services/liveCaption';
import { ownTranscript } from '../services/conversationText';
import { subtitle } from '../services/faceLayout';
import { speakOnTable } from '../services/faceSpeech';
import { facePhrase, Request, REQUESTS } from '../config/facePhrases';

interface Props {
    entries: ConversationEntry[]; live: LiveLine[];
    /** The reader's language; the half shows the other person's words translated into it. */
    language: string;
    /** Turned to face the person across the table. */
    flipped: boolean;
    /** Flex share of the screen; the half whose reader has the next sentence is larger. */
    weight: number;
    /** Whether this half has the larger share, so it can afford the line before. */
    reading: boolean;
    active: boolean;
    /** Shown before anything has been said: the opening card, in the reader's language. */
    opening: string;
    /** A request from the other person, already in this reader's language, or ''. */
    request: string;
    speakerAllowed: boolean;
    onRequest: (request: Request) => void;
}

/** How long a tapped line keeps its original words on screen. */
const DETAIL_MS = 6000;

/**
 * One reader's half of Face to face, laid out from their edge: the sentence to read now, large and fitted
 * to the space, the one before it small above, then along their edge their own words as heard, with room
 * for a few lines, and the two quick requests they can send. Tapping the sentence shows the words as spoken and plays it again.
 */
export function FaceHalf(props: Props) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const line = subtitle(props.entries, props.live, props.language);
    const own = ownTranscript(props.entries, props.live, props.language);
    const [detail, setDetail] = useState<string | null>(null);
    const shown = detail !== null && detail === line.entry?.id;
    useEffect(() => {
        if (detail === null) return;
        const timer = setTimeout(() => setDetail(null), DETAIL_MS);
        return () => clearTimeout(timer);
    }, [detail]);
    const tap = () => {
        if (!line.entry) return;
        setDetail(line.entry.id);
        void speakOnTable(line.entry.translated, props.language, props.speakerAllowed);
    };

    return <View style={[styles.half, { flex: props.weight }, props.flipped && styles.flipped]}>
        <View style={styles.reading}>
            {!line.current && !props.request
                ? <Text style={styles.opening}>{props.opening}</Text>
                : <>
                    {props.reading && !!line.previous && <Text numberOfLines={2} style={styles.previous}>{line.previous}</Text>}
                    {!!props.request && <View style={styles.request} accessibilityLiveRegion="polite"><Text style={styles.requestText}>{props.request}</Text></View>}
                    {!!line.current && <Pressable accessibilityRole="button" accessibilityHint="Shows the words as spoken and plays the line again"
                        disabled={!line.entry} onPress={tap} style={({ pressed }) => pressed && styles.pressed}>
                        <Text accessibilityLiveRegion={props.flipped ? 'none' : 'polite'} numberOfLines={props.reading ? 5 : 3} adjustsFontSizeToFit minimumFontScale={0.5}
                            style={[styles.current, line.live && styles.forming]}>{line.current}</Text>
                    </Pressable>}
                    {shown && !!line.entry && <Text style={styles.original}>{line.entry.original}</Text>}
                </>}
        </View>
        <View style={styles.edge}>
            {!!own.text && <Text numberOfLines={3} style={[styles.own, own.live && styles.ownLive]}>{own.text}</Text>}
            {props.active && <View style={styles.chips}>{REQUESTS.map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={facePhrase(item.label, props.language)}
                onPress={() => props.onRequest(item.id)} style={({ pressed }) => [styles.chip, pressed && styles.pressed]}>
                <Ionicons name={item.icon} size={16} color={theme.colors.textSecondary} />
                <Text numberOfLines={1} style={styles.chipText}>{facePhrase(item.label, props.language)}</Text>
            </Pressable>)}</View>}
        </View>
    </View>;
}

const createStyles = (t: AppTheme) => {
    const large = t.typography.sizes.display;
    return StyleSheet.create({
        half: { minHeight: 0, paddingHorizontal: t.spacing.md, paddingTop: t.spacing.md, gap: t.spacing.sm },
        flipped: { transform: [{ rotate: '180deg' }] },
        // The sentence sits towards the reader's edge, the way subtitles sit low on a screen.
        reading: { flex: 1, minHeight: 0, justifyContent: 'flex-end', gap: t.spacing.md, overflow: 'hidden' },
        opening: { fontSize: t.typography.sizes.h2, lineHeight: Math.round(t.typography.sizes.h2 * 1.4), color: t.colors.textSecondary, letterSpacing: t.typography.tracking.lead },
        previous: { fontSize: t.typography.sizes.lead, lineHeight: Math.round(t.typography.sizes.lead * 1.4), color: t.colors.textSecondary, opacity: t.opacity.muted },
        current: { fontSize: large, lineHeight: Math.round(large * 1.25), letterSpacing: t.typography.tracking.title, color: t.colors.textPrimary, fontWeight: t.typography.weight.medium },
        // Still being spoken: the accent marks it live, and the trailing ellipsis unfinished.
        forming: { color: t.colors.accent, opacity: 0.85 },
        original: { fontSize: t.typography.sizes.body, lineHeight: t.layout.lineHeight, color: t.colors.textSecondary },
        request: { alignSelf: 'flex-start', backgroundColor: t.colors.counterpartSoft, borderRadius: t.borderRadius.md, paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.sm },
        requestText: { fontSize: t.typography.sizes.h2, lineHeight: Math.round(t.typography.sizes.h2 * 1.35), color: t.colors.counterpart, fontWeight: t.typography.weight.medium },
        // Along the reader's edge: their own words as heard on a full-width row, then the two requests they can send.
        edge: { gap: t.spacing.sm, paddingTop: t.spacing.sm, paddingBottom: t.spacing.sm },
        own: { fontSize: t.typography.sizes.body, lineHeight: t.layout.lineHeight, color: t.colors.textSecondary },
        chips: { flexDirection: 'row', justifyContent: 'flex-end', gap: t.spacing.sm },
        ownLive: { color: t.colors.accent },
        chip: { minHeight: t.layout.touch, flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs, paddingHorizontal: t.spacing.md, borderRadius: t.borderRadius.round, borderWidth: t.layout.stroke, borderColor: t.colors.border },
        chipText: { fontSize: t.typography.sizes.small, color: t.colors.textPrimary },
        pressed: { opacity: t.opacity.pressed },
    });
};
