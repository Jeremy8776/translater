import React, { useEffect, useRef, useState } from 'react';
import { Animated, LayoutAnimation, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { ConversationEntry } from '../services/conversationSession';
import { LiveLine } from '../services/liveCaption';
import { askable, Caption, captionOpacity, captionThread } from '../services/faceLayout';
import { facePhrase, Request, REQUESTS } from '../config/facePhrases';

interface Props {
    entries: ConversationEntry[]; live: LiveLine[];
    /** The reader's language: their own words show as heard, the other person's translated into it. */
    language: string;
    /** Turned to face the person across the table. */
    flipped: boolean;
    /** This reader's colour, for the glow along their edge when it is their turn. */
    tone: string;
    active: boolean;
    /** Shown before anything has been said: the opening card, in the reader's language. */
    opening: string;
    /** A request from the other person, already in this reader's language, or ''. */
    request: string;
    /** Say a tapped line's translation again. */
    onReplay: (entry: ConversationEntry) => void;
    onRequest: (request: Request) => void;
}

/** How long a tapped line keeps its original words on screen. */
const DETAIL_MS = 6000;
/** How long Say again and Slower stay offered after the other person finishes a line. */
const ASK_MS = 8000;
/** The your-turn glow: in quickly, held while the line is read, then out slowly. */
const GLOW = { in: 180, hold: 1600, out: 900 };

/**
 * One reader's half of Face to face: a caption thread read from their edge. The newest line sits nearest
 * them and older ones drift away and fade. The other person's words are large; the reader's own are small
 * and to the right, as heard, so they can check the phone understood them without looking elsewhere.
 * Tapping a line plays its translation again; one of theirs also shows the words as spoken. Say again and Slower appear only
 * just after the other person finishes a line, which is the only time they are wanted. At that moment a
 * soft glow along the reader's edge says it is their turn, without anyone pointing.
 */
export function FaceHalf(props: Props) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const thread = captionThread(props.entries, props.live, props.language);

    // New lines ease in and push the older ones up, rather than the thread jumping.
    const shape = thread.map(line => line.key).join('|');
    const lastShape = useRef(shape);
    if (lastShape.current !== shape) {
        lastShape.current = shape;
        LayoutAnimation.configureNext(LayoutAnimation.create(220, 'easeInEaseOut', 'opacity'));
    }

    const [detail, setDetail] = useState<string | null>(null);
    useEffect(() => {
        if (detail === null) return;
        const timer = setTimeout(() => setDetail(null), DETAIL_MS);
        return () => clearTimeout(timer);
    }, [detail]);

    const ask = askable(thread)?.id ?? null;
    const [offered, setOffered] = useState<string | null>(null);
    const glow = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        setOffered(ask);
        if (ask === null) return;
        Animated.sequence([
            Animated.timing(glow, { toValue: 1, duration: GLOW.in, useNativeDriver: true }),
            Animated.delay(GLOW.hold),
            Animated.timing(glow, { toValue: 0, duration: GLOW.out, useNativeDriver: true }),
        ]).start();
        const timer = setTimeout(() => setOffered(null), ASK_MS);
        return () => clearTimeout(timer);
    }, [ask, glow]);

    const tap = (line: Caption) => {
        if (!line.entry) return;
        setDetail(line.key);
        props.onReplay(line.entry);
    };

    const caption = (line: Caption, age: number) => {
        const style = { opacity: captionOpacity(age) };
        if (line.mine) return <Pressable key={line.key} accessibilityRole="button" accessibilityHint="Plays the translation again"
            disabled={!line.entry} onPress={() => tap(line)} style={({ pressed }) => [styles.mineLine, style, pressed && styles.pressed]}>
            <Text numberOfLines={age ? 2 : 4} style={[styles.mine, line.live && styles.live]}>{line.text}</Text>
        </Pressable>;
        return <Pressable key={line.key} accessibilityRole="button" accessibilityHint="Shows the words as spoken and plays the line again"
            disabled={!line.entry} onPress={() => tap(line)} style={({ pressed }) => [style, pressed && styles.pressed]}>
            <Text accessibilityLiveRegion={!age && !props.flipped ? 'polite' : 'none'} numberOfLines={age ? 2 : 4}
                adjustsFontSizeToFit={!age} minimumFontScale={0.5} style={[age ? styles.theirs : styles.newest, line.live && styles.live]}>{line.text}</Text>
            {detail === line.key && !!line.entry && <Text style={styles.original}>{line.entry.original}</Text>}
        </Pressable>;
    };

    return <View style={[styles.half, props.flipped && styles.flipped]}>
        <View style={styles.thread}>
            {!thread.length && !props.request
                ? <Text style={styles.opening}>{props.opening}</Text>
                : thread.map((line, index) => caption(line, thread.length - 1 - index))}
            {!!props.request && <View style={styles.request} accessibilityLiveRegion="polite"><Text style={styles.requestText}>{props.request}</Text></View>}
        </View>
        {props.active && <Animated.View pointerEvents="none" style={[styles.glow, { backgroundColor: props.tone, opacity: glow }]} />}
        {props.active && offered !== null && offered === ask && <View style={styles.chips}>
            {REQUESTS.map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={facePhrase(item.label, props.language)}
                onPress={() => props.onRequest(item.id)} style={({ pressed }) => [styles.chip, pressed && styles.pressed]}>
                <Ionicons name={item.icon} size={16} color={theme.colors.textSecondary} />
                <Text numberOfLines={1} style={styles.chipText}>{facePhrase(item.label, props.language)}</Text>
            </Pressable>)}
        </View>}
    </View>;
}

const createStyles = (t: AppTheme) => {
    const large = t.typography.sizes.display;
    return StyleSheet.create({
        half: { flex: 1, minHeight: 0, paddingHorizontal: t.spacing.lg, paddingVertical: t.spacing.md, gap: t.spacing.sm },
        flipped: { transform: [{ rotate: '180deg' }] },
        // Lines stack towards the reader's edge, the way captions sit low on a screen; the oldest clip away.
        thread: { flex: 1, minHeight: 0, justifyContent: 'flex-end', gap: t.spacing.md, overflow: 'hidden' },
        opening: { fontSize: t.typography.sizes.h2, lineHeight: Math.round(t.typography.sizes.h2 * 1.4), color: t.colors.textSecondary, letterSpacing: t.typography.tracking.lead },
        newest: { fontSize: large, lineHeight: Math.round(large * 1.25), letterSpacing: t.typography.tracking.title, color: t.colors.textPrimary, fontWeight: t.typography.weight.medium },
        theirs: { fontSize: t.typography.sizes.h2, lineHeight: Math.round(t.typography.sizes.h2 * 1.35), color: t.colors.textPrimary },
        // The reader's own words: quieter and to the right, like your side of a chat.
        mineLine: { alignSelf: 'flex-end', maxWidth: '85%' },
        mine: { textAlign: 'right', fontSize: t.typography.sizes.body, lineHeight: t.layout.lineHeight, color: t.colors.textSecondary },
        // Still being spoken: the accent marks it live, and the trailing ellipsis unfinished.
        live: { color: t.colors.accent },
        original: { marginTop: t.spacing.xs, fontSize: t.typography.sizes.body, lineHeight: t.layout.lineHeight, color: t.colors.textSecondary },
        request: { alignSelf: 'flex-start', backgroundColor: t.colors.counterpartSoft, borderRadius: t.borderRadius.md, paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.sm },
        requestText: { fontSize: t.typography.sizes.h2, lineHeight: Math.round(t.typography.sizes.h2 * 1.35), color: t.colors.counterpart, fontWeight: t.typography.weight.medium },
        // Along the reader's edge, only while it is their turn; never a resting line.
        glow: { position: 'absolute', left: t.spacing.lg, right: t.spacing.lg, bottom: 0, height: t.spacing.xs, borderRadius: t.borderRadius.round },
        chips: { flexDirection: 'row', justifyContent: 'flex-end', gap: t.spacing.sm },
        chip: { minHeight: t.layout.touch, flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs, paddingHorizontal: t.spacing.md, borderRadius: t.borderRadius.round, borderWidth: t.layout.stroke, borderColor: t.colors.border },
        chipText: { fontSize: t.typography.sizes.small, color: t.colors.textPrimary },
        pressed: { opacity: t.opacity.pressed },
    });
};
