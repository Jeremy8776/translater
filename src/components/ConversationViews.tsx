import React, { useRef } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { ConversationEntry } from '../services/conversationSession';
import { LiveLine } from '../services/liveCaption';
import { forming, formingOriginal } from '../services/conversationText';

interface Props {
    entries: ConversationEntry[]; selfLanguage: string; otherLanguage: string;
    /** Words still being recognised, per language run, already free of the phone's own playback. */
    live: LiveLine[];
}

/**
 * Listen: one way. What the other person says, translated large for you, with their words as heard beneath
 * so you can tell a mistranslation from a mishearing; words still being spoken form at the end. Your own held
 * replies sit in order among them, marked as yours, with what the phone said aloud beneath.
 */
export function ListenView(props: Props) {
    return <OneWay {...props} heard={props.otherLanguage} reader={props.selfLanguage} />;
}

/** One way: lines heard in one language, shown translated for a reader of the other. */
function OneWay(props: Props & { heard: string; reader: string }) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const list = useRef<ScrollView>(null);
    // Listen only ever hears the other language, so a line in the wearer's own is a reply they held the button for.
    const reply = (entry: ConversationEntry) => entry.from === props.reader && entry.isSelf === true;
    const heard = props.entries.filter(entry => entry.from === props.heard || reply(entry));
    const liveOriginal = formingOriginal(props.live, props.reader);
    // Only Listen marks the wearer's own line: there it is not played. In Speaker every line is the wearer's.
    const wearer = (entry: ConversationEntry) => props.heard === props.otherLanguage && entry.isSelf === true;
    return <ScrollView ref={list} style={styles.history} contentContainerStyle={styles.halfBody} onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}>
        {heard.map((entry, index) => reply(entry) ? <View key={entry.id} style={styles.line}>
            <Text style={styles.reply}>{`You · ${entry.original}`}</Text>
            <Text style={styles.original}>{entry.status === 'complete' ? entry.translated : entry.status === 'failed' ? 'Not translated, not said aloud' : 'Translating…'}</Text>
        </View> : <View key={entry.id} style={styles.line}>
            {/* The wearer's own line: kept small and readable, so a wrong voice match is seen, not lost. */}
            {entry.status === 'complete'
                ? <Text style={wearer(entry) ? styles.original : index === heard.length - 1 && !liveOriginal ? styles.latest : styles.earlier}>{entry.translated}</Text>
                // A failed line stays: hiding it would hide that someone spoke.
                : <Text style={styles.pending}>{entry.status === 'failed' ? 'Not translated' : 'Translating…'}</Text>}
            <Text style={styles.original}>{wearer(entry) ? `Your voice, not played · ${entry.original}` : entry.status === 'complete' && entry.translated === entry.original ? 'Already in your language, not played' : entry.original}</Text>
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
        history: { flex: 1 },
        halfBody: { gap: t.spacing.xl, paddingVertical: t.spacing.lg, paddingHorizontal: t.spacing.md },
        line: { gap: t.spacing.sm },
        latest: { ...reading, color: t.colors.textPrimary },
        earlier: { ...reading, color: t.colors.textSecondary },
        // Still being spoken: the accent colour marks it as live, and the trailing ellipsis as unfinished.
        forming: { ...reading, color: t.colors.accent, opacity: t.opacity.live },
        // The words as spoken, in the speaker's language, beneath each translation.
        original: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight },
        pending: { fontSize: t.typography.sizes.body, lineHeight: t.layout.lineHeight, color: t.colors.textSecondary },
        // The wearer knows what they said, so it is smaller than what others said.
        reply: { fontSize: t.typography.sizes.body, lineHeight: t.layout.lineHeight, color: t.colors.accent },
        formingOriginal: { color: t.colors.accent, opacity: t.opacity.muted },
    });
};
