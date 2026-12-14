import React, { useRef } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { TranscriptEntry } from '../hooks/useTranslation';
import { PreviewLine } from '../services/typingPreview';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { Action, Busy, EmptyState, IconButton } from './Controls';

interface Props {
    entries: TranscriptEntry[]; currentText: string; busy: boolean; configured: boolean;
    /** The packs are still being checked: show that, not a request to download them. */
    checking: boolean;
    /** One line shown before anything is said or typed. */
    emptyText: string;
    /** The translation of the message still in the field. The field itself shows the original. */
    preview: PreviewLine | null;
    onSetup: () => void; onReplay: (entry: TranscriptEntry) => void; onRetry: (entry: TranscriptEntry) => void;
}

/**
 * The typed transcript: the translation large, the original beneath, and a hairline on your own lines.
 * A new entry always scrolls into view, so there is no "back to latest" control: with the keyboard open a
 * single entry can be taller than the list, which made that control appear after one message.
 */
export function Conversation(props: Props) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const list = useRef<FlatList<TranscriptEntry>>(null);
    const atBottom = useRef(true);
    const count = useRef(props.entries.length);

    if (!props.entries.length && !props.currentText && !props.preview) {
        if (props.checking) return <View style={styles.empty}><Busy label="Checking translation packs…" /></View>;
        if (!props.configured) return <EmptyState icon="cloud-download-outline" title="Download a translation pack" body="Translation runs on this phone. Download a pack once in Settings."
            action={<Action label="Open settings" icon="settings-outline" onPress={props.onSetup} />} />;
        return <EmptyState icon="chatbubbles-outline" body={props.emptyText} />;
    }

    return <FlatList ref={list} data={props.entries} keyExtractor={entry => entry.id} contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}
        style={styles.container}
        onScroll={event => {
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
            atBottom.current = contentSize.height - contentOffset.y - layoutMeasurement.height < theme.layout.touch;
        }}
        scrollEventThrottle={32}
        onContentSizeChange={() => {
            const added = props.entries.length > count.current;
            count.current = props.entries.length;
            if (added || atBottom.current) list.current?.scrollToEnd({ animated: false });
        }}
        renderItem={({ item }) => <View style={[styles.entry, item.isYou && styles.mine]}>
            <View style={styles.row}>
                {item.status === 'complete'
                    ? <Text selectable style={styles.translated}>{item.translated}</Text>
                    : <Text accessibilityLiveRegion="polite" style={styles.pending}>{item.status === 'failed' ? 'Not translated' : 'Translating…'}</Text>}
                {item.status === 'complete' && <IconButton label={'Read translation: ' + item.translated} icon="volume-medium-outline" disabled={props.busy} onPress={() => props.onReplay(item)} />}
            </View>
            <Text selectable style={styles.original}>{item.original}</Text>
            {item.status === 'failed' && <Action secondary label="Retry translation" onPress={() => props.onRetry(item)} disabled={props.busy} />}
        </View>}
        ListFooterComponent={<>
            {/* Not a live region: it changes with every key, and a screen reader would talk over the typing. */}
            {!!props.preview && <Text selectable accessibilityLabel={'Translation so far: ' + props.preview.translated}
                style={[styles.preview, styles.draft, !props.preview.settled && styles.unsettled]}>{props.preview.translated}</Text>}
            {!!props.currentText && <Text style={[styles.original, styles.draft]}>{props.currentText}</Text>}
        </>}
    />;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
    container: { flex: 1, minHeight: 0 },
    empty: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: t.spacing.md, paddingHorizontal: t.spacing.md },
    list: { gap: t.spacing.xl, paddingVertical: t.spacing.lg },
    // No cards and no labels. A hairline marks your own lines and the translation carries the weight.
    entry: { gap: t.spacing.xs, paddingLeft: t.spacing.md, borderLeftWidth: t.layout.stroke * 2, borderLeftColor: t.colors.transparent },
    mine: { borderLeftColor: t.colors.accent },
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: t.spacing.sm },
    translated: { flex: 1, fontSize: t.typography.sizes.speech, letterSpacing: t.typography.tracking.title, color: t.colors.textPrimary, lineHeight: t.spacing.xl + t.spacing.xs },
    pending: { flex: 1, fontSize: t.typography.sizes.speech, letterSpacing: t.typography.tracking.title, color: t.colors.textSecondary, opacity: t.opacity.muted },
    original: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight },
    // The same type as a sent translation, grey until the accurate engine has translated the rested text.
    preview: { fontSize: t.typography.sizes.speech, letterSpacing: t.typography.tracking.title, color: t.colors.textPrimary, lineHeight: t.spacing.xl + t.spacing.xs },
    unsettled: { color: t.colors.textSecondary },
    draft: { paddingTop: t.spacing.lg, paddingLeft: t.spacing.md },
});
