import React, { useRef } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { TranscriptEntry } from '../hooks/useTranslation';
import { useFollowLatest } from '../hooks/useFollowLatest';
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
 * Tapping an entry reads its translation again. A message just sent always scrolls into view, since the reader
 * sent it; anything else leaves them where they scrolled to (services/followLatest.ts). There is no "back to
 * latest" control: with the keyboard open a single entry can be taller than the list, which made it appear
 * after one message.
 */
export function Conversation(props: Props) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const list = useRef<FlatList<TranscriptEntry>>(null);
    const { follow, scrollProps } = useFollowLatest(() => list.current?.scrollToEnd({ animated: false }), theme.layout.touch);
    const count = useRef(props.entries.length);
    // Cleared: the next message counts as new again.
    if (!props.entries.length) count.current = 0;

    if (!props.entries.length && !props.currentText && !props.preview) {
        if (props.checking) return <View style={styles.empty}><Busy label="Checking translation packs…" /></View>;
        if (!props.configured) return <EmptyState title="Download a translation pack" body="Translation runs on this phone. Download a pack once in Settings."
            action={<Action label="Open settings" icon="settings-outline" onPress={props.onSetup} />} />;
        return <EmptyState body={props.emptyText} />;
    }

    return <FlatList ref={list} data={props.entries} keyExtractor={entry => entry.id} contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}
        style={styles.container}
        {...scrollProps}
        onContentSizeChange={() => {
            const added = props.entries.length > count.current;
            count.current = props.entries.length;
            if (added) follow.release(); else follow.changed();
        }}
        // Not one accessible element: the icon is the labelled control, and the text stays readable by itself.
        // The empty long press keeps selecting text from also reading it aloud on release.
        renderItem={({ item }) => <Pressable accessible={false} disabled={props.busy || item.status !== 'complete'} onPress={() => props.onReplay(item)} onLongPress={() => undefined}
            style={({ pressed }) => [styles.entry, item.isYou && styles.mine, pressed && styles.pressed]}>
            <View style={styles.row}>
                {item.status === 'complete'
                    ? <Text selectable style={styles.translated}>{item.translated}</Text>
                    : <Text accessibilityLiveRegion="polite" style={styles.pending}>{item.status === 'failed' ? 'Not translated' : 'Translating…'}</Text>}
                {item.status === 'complete' && <IconButton label={'Read translation: ' + item.translated} icon="volume-medium-outline" disabled={props.busy} onPress={() => props.onReplay(item)} />}
            </View>
            <Text selectable style={styles.original}>{item.original}</Text>
            {item.status === 'failed' && <Action secondary label="Retry translation" onPress={() => props.onRetry(item)} disabled={props.busy} />}
        </Pressable>}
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
    pressed: { opacity: t.opacity.pressed },
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: t.spacing.sm },
    translated: { flex: 1, fontSize: t.typography.sizes.speech, letterSpacing: t.typography.tracking.title, color: t.colors.textPrimary, lineHeight: t.spacing.xl + t.spacing.xs },
    pending: { flex: 1, fontSize: t.typography.sizes.speech, letterSpacing: t.typography.tracking.title, color: t.colors.textSecondary, opacity: t.opacity.muted },
    original: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight },
    // The same type as a sent translation, grey until the accurate engine has translated the rested text.
    preview: { fontSize: t.typography.sizes.speech, letterSpacing: t.typography.tracking.title, color: t.colors.textPrimary, lineHeight: t.spacing.xl + t.spacing.xs },
    unsettled: { color: t.colors.textSecondary },
    draft: { paddingTop: t.spacing.lg, paddingLeft: t.spacing.md },
});
