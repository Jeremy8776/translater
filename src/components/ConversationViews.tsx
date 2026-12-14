import React, { useRef } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { ConversationEntry } from '../services/conversationSession';
import { LiveLine } from '../services/liveCaption';
import { forming, formingOriginal, ownTranscript, textIn } from '../services/conversationText';

interface Props {
    entries: ConversationEntry[]; selfLanguage: string; otherLanguage: string;
    /** Words still being recognised, per language run, already free of the phone's own playback. */
    live: LiveLine[];
}
type Styles = ReturnType<typeof createStyles>;

function Half(props: { entries: ConversationEntry[]; live: LiveLine[]; language: string; flipped: boolean; styles: Styles }) {
    const list = useRef<ScrollView>(null);
    const { styles } = props;
    // Only what the other person said: reading your own words back interleaved two text sizes on the S24.
    const theirs = props.entries.filter(entry => entry.from !== props.language);
    // A line still translating takes no row of its own: a run of them stacked empty "…" rows on the S24.
    const lines = theirs.filter(entry => entry.status === 'complete' && textIn(entry, props.language).text);
    const translating = theirs.some(entry => entry.status === 'pending');
    // The tail: the other person's words still being spoken, translated, else "…" while a sentence translates.
    const tail = formingOriginal(props.live, props.language) ? forming(props.live, props.language) : translating ? '…' : '';
    // This reader's own words as heard, pinned to the edge nearest them, so a speaker checks recognition facing them.
    const own = ownTranscript(props.entries, props.live, props.language);
    return <View style={[styles.half, props.flipped && styles.flipped]}>
        <ScrollView ref={list} style={styles.history} contentContainerStyle={styles.halfBody} onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}>
            {lines.map((entry, index) => <Text key={entry.id} style={index === lines.length - 1 && !tail ? styles.latest : styles.earlier}>{textIn(entry, props.language).text}</Text>)}
            {!!tail && <Text accessibilityLiveRegion="polite" style={styles.forming}>{tail}</Text>}
        </ScrollView>
        {!!own.text && <Text numberOfLines={2} style={[styles.own, own.live && styles.ownLive]}>{own.text}</Text>}
    </View>;
}

/**
 * Face to face: the phone lies between two people. The far half is turned to face the other person and
 * the near half faces you. Each half shows what the other person said, translated, newest brightest, with
 * words still being spoken forming at the end; along its near edge, the reader's own words as the phone heard them.
 */
export function SplitView(props: Props) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    return <View style={styles.split}>
        <Half entries={props.entries} live={props.live} language={props.otherLanguage} flipped styles={styles} />
        <View style={styles.divider} />
        <Half entries={props.entries} live={props.live} language={props.selfLanguage} flipped={false} styles={styles} />
    </View>;
}

/**
 * Listen: one way. What the other person says, translated large for you, with their words as heard beneath
 * so you can tell a mistranslation from a mishearing; words still being spoken form at the end.
 */
export function ListenView(props: Props) {
    return <OneWay {...props} heard={props.otherLanguage} reader={props.selfLanguage} />;
}

/**
 * Speaker: the opposite of Listen. Your words, translated large so the other person can also read what the
 * phone says, with your words as heard beneath so you can check recognition.
 */
export function SpeakerView(props: Props) {
    return <OneWay {...props} heard={props.selfLanguage} reader={props.otherLanguage} />;
}

/** One way: lines heard in one language, shown translated for a reader of the other. */
function OneWay(props: Props & { heard: string; reader: string }) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const list = useRef<ScrollView>(null);
    const heard = props.entries.filter(entry => entry.from === props.heard && entry.status !== 'failed');
    const liveOriginal = formingOriginal(props.live, props.reader);
    // Only Listen marks the wearer's own line: there it is not played. In Speaker every line is the wearer's.
    const wearer = (entry: ConversationEntry) => props.heard === props.otherLanguage && entry.isSelf === true;
    return <ScrollView ref={list} style={styles.history} contentContainerStyle={styles.halfBody} onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}>
        {heard.map((entry, index) => <View key={entry.id} style={styles.line}>
            {/* The wearer's own line: kept small and readable, so a wrong voice match is seen, not lost. */}
            <Text style={wearer(entry) ? styles.original : index === heard.length - 1 && !liveOriginal ? styles.latest : styles.earlier}>{entry.status === 'complete' ? entry.translated : '…'}</Text>
            <Text style={styles.original}>{wearer(entry) ? `Your voice, not played · ${entry.original}` : entry.original}</Text>
        </View>)}
        {!!liveOriginal && <View style={styles.line} accessibilityLiveRegion="polite">
            <Text style={styles.forming}>{forming(props.live, props.reader)}</Text>
            <Text style={[styles.original, styles.formingOriginal]}>{liveOriginal}</Text>
        </View>}
    </ScrollView>;
}

const createStyles = (t: AppTheme) => {
    // The translated line, read across a table. Title tracking and a 1.3 line height packed it into a dense
    // block on the S24, so it gets lead tracking and a 1.4 line height to read as separate lines of speech.
    const reading = { fontSize: t.typography.sizes.speech, letterSpacing: t.typography.tracking.lead, lineHeight: Math.round(t.typography.sizes.speech * 1.4) };
    return StyleSheet.create({
        split: { flex: 1, gap: t.spacing.md },
        half: { flex: 1, minHeight: 0, gap: t.spacing.sm },
        history: { flex: 1 },
        // Your own words as heard: small, along the edge nearest you, above a hairline from the conversation.
        own: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight, paddingTop: t.spacing.sm, paddingHorizontal: t.spacing.md, borderTopWidth: t.layout.stroke, borderColor: t.colors.border },
        ownLive: { color: t.colors.accent },
        flipped: { transform: [{ rotate: '180deg' }] },
        halfBody: { gap: t.spacing.xl, paddingVertical: t.spacing.lg, paddingHorizontal: t.spacing.md },
        divider: { height: t.layout.stroke, backgroundColor: t.colors.border },
        line: { gap: t.spacing.sm },
        latest: { ...reading, color: t.colors.textPrimary },
        earlier: { ...reading, color: t.colors.textSecondary },
        // Still being spoken: the accent colour marks it as live, and the trailing ellipsis as unfinished.
        forming: { ...reading, color: t.colors.accent, opacity: 0.8 },
        // The words as spoken, in the speaker's language, beneath each translation.
        original: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight },
        formingOriginal: { color: t.colors.accent, opacity: 0.6 },
    });
};
