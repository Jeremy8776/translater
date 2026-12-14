import React, { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';

type Icon = React.ComponentProps<typeof Ionicons>['name'];
interface ActionProps {
    label: string; onPress: () => void; icon?: Icon; secondary?: boolean; disabled?: boolean; loading?: boolean;
    /** A short action at the end of a settings row. Still a full-height touch target. */
    compact?: boolean;
    /** For a short visible label ("Download") that needs its subject read out. */
    accessibilityLabel?: string;
}

/** Consistent labels, focus semantics and generous touch targets for primary actions. */
export function Action({ label, onPress, icon, secondary, disabled, loading, compact, accessibilityLabel }: ActionProps) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const color = secondary ? theme.colors.textPrimary : theme.colors.onAccent;
    return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: Boolean(disabled), busy: Boolean(loading) }}
        disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.action, compact && styles.compact, secondary && styles.secondary, disabled && styles.disabled, pressed && styles.pressed]}>
        {loading ? <ActivityIndicator color={color} /> : icon ? <Ionicons name={icon} size={theme.layout.icon} color={color} /> : null}
        <Text style={[styles.actionText, compact && styles.compactText, secondary && styles.secondaryText]}>{label}</Text>
    </Pressable>;
}

/**
 * Every icon-only action exposes a meaningful screen-reader name. Given `checked`, it is an on/off switch
 * instead, drawn in the accent colour while on.
 */
export function IconButton({ label, onPress, icon, disabled, checked }: { label: string; onPress: () => void; icon: Icon; disabled?: boolean; checked?: boolean }) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const toggle = checked !== undefined;
    return <Pressable accessibilityRole={toggle ? 'switch' : 'button'} accessibilityLabel={label} accessibilityState={toggle ? { disabled: Boolean(disabled), checked } : { disabled: Boolean(disabled) }}
        disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.iconButton, disabled && styles.disabled, pressed && styles.pressed]}>
        <Ionicons name={icon} size={theme.layout.icon} color={checked ? theme.colors.accent : theme.colors.textSecondary} />
    </Pressable>;
}

/**
 * A problem the person can act on: the message, an optional way to fix it, and dismiss. One shape for every
 * screen, so an error never pushes a full-width button into the controls below it.
 */
export function ErrorNote({ message, onDismiss, action, onAction }: { message: string; onDismiss: () => void; action?: string; onAction?: () => void }) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    return <View style={styles.error}>
        <Text accessibilityRole="alert" style={styles.errorText}>{message}</Text>
        {!!action && !!onAction && <Action compact secondary label={action} onPress={onAction} />}
        <IconButton label="Dismiss error" icon="close" onPress={onDismiss} />
    </View>;
}

/**
 * Something is being prepared and the person should wait: a small spinner and what is happening, in words.
 * One shape for every wait (checking, loading the translator, opening the microphone), so a pause never
 * looks like a fault. Announced politely to screen readers.
 */
export function Busy({ label }: { label: string }) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    return <View style={styles.busy} accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={theme.colors.accent} />
        <Text style={styles.busyText}>{label}</Text>
    </View>;
}

/**
 * What a screen shows before there is anything in it: an optional title, one sentence, and at most one
 * action. No icon: the mode bar already says which mode this is. Every mode and setup screen uses it.
 */
export function EmptyState({ title, body, action }: { title?: string; body: string; action?: React.ReactNode }) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    return <View style={styles.empty}>
        {!!title && <Text accessibilityRole="header" style={styles.emptyTitle}>{title}</Text>}
        <Text style={styles.emptyBody}>{body}</Text>
        {action}
    </View>;
}

/**
 * Two or three peer choices in one pill, the same shape as the mode bar: the chosen one filled. For a choice
 * that changes how a screen works (Speaker's hold to talk or open mic), where chips would read as filters.
 */
export function Segmented<T extends string>({ label, options, value, onChange, disabled }: {
    label: string; options: { value: T; label: string; hint?: string }[]; value: T; onChange: (value: T) => void; disabled?: boolean;
}) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    return <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.segmented}>
        {options.map(option => {
            const chosen = option.value === value;
            return <Pressable key={option.value} accessibilityRole="radio" accessibilityLabel={option.label} accessibilityHint={option.hint}
                accessibilityState={{ checked: chosen, disabled: Boolean(disabled) }} disabled={disabled} onPress={() => onChange(option.value)}
                style={({ pressed }) => [styles.segment, chosen && styles.segmentChosen, disabled && !chosen && styles.disabled, pressed && styles.pressed]}>
                <Text numberOfLines={1} style={[styles.segmentText, chosen && styles.segmentTextChosen]}>{option.label}</Text>
            </Pressable>;
        })}
    </View>;
}

/**
 * Native Modal supplies focus isolation and Android back dismissal; content remains scrollable with the keyboard.
 * `page` fills the screen on the app background with no scrim, so the system bar areas keep the
 * same colour as every other screen. Without it the sheet floats over a dimmed screen.
 */
export function Sheet({ visible, title, onClose, page, children }: { visible: boolean; title: string; onClose: () => void; page?: boolean; children: React.ReactNode }) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const insets = useSafeAreaInsets();
    const gap = page ? 0 : theme.spacing.md;
    return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
        {/* A modal window is never resized for the keyboard or the system bars, so both are padded here.
            KeyboardAvoidingView overwrites its own paddingBottom, so the system bar padding sits on the inner view. */}
        <KeyboardAvoidingView behavior="padding" style={[styles.avoider, page && styles.pageAvoider]}>
          <View style={[styles.backdrop, page && styles.pageBackdrop, { paddingTop: insets.top + gap, paddingBottom: insets.bottom + gap }]}>
            <View style={[styles.sheet, page && styles.page]} accessibilityViewIsModal>
                <View style={styles.sheetHeader}>
                    <Text accessibilityRole="header" style={styles.title}>{title}</Text>
                    <IconButton label={'Close ' + title.toLowerCase()} icon="close" onPress={onClose} />
                </View>
                <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>{children}</ScrollView>
            </View>
          </View>
        </KeyboardAvoidingView>
    </Modal>;
}

/** A titled row that renders its children only when opened, so rarely used tools cost nothing. It sits in a settings card like any other row. */
export function Collapsible({ title, value, children }: { title: string; value?: string; children: React.ReactNode }) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const [open, setOpen] = useState(false);
    return <View style={styles.collapsible}>
        <Pressable accessibilityRole="button" accessibilityLabel={value ? `${title}, ${value}` : title} accessibilityState={{ expanded: open }}
            onPress={() => setOpen(!open)} style={({ pressed }) => [styles.collapsibleHeader, pressed && styles.pressed]}>
            <Text style={styles.collapsibleTitle}>{title}</Text>
            {!!value && <Text numberOfLines={1} style={styles.collapsibleValue}>{value}</Text>}
            <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={theme.layout.icon} color={theme.colors.textSecondary} />
        </Pressable>
        {open && <View style={styles.collapsibleBody}>{children}</View>}
    </View>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
    collapsible: { borderTopWidth: t.layout.stroke, borderColor: t.colors.border },
    collapsibleHeader: { minHeight: t.layout.touch + t.spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing.md, paddingHorizontal: t.spacing.md },
    collapsibleTitle: { fontSize: t.typography.sizes.body, color: t.colors.textPrimary, flexShrink: 1 },
    collapsibleValue: { flex: 1, textAlign: 'right', fontSize: t.typography.sizes.small, color: t.colors.textSecondary },
    collapsibleBody: { gap: t.spacing.md, paddingHorizontal: t.spacing.md, paddingBottom: t.spacing.md },
    compact: { minHeight: t.layout.touch, paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.sm },
    compactText: { fontSize: t.typography.sizes.small },
    action: { minHeight: t.layout.touch + t.spacing.sm, paddingHorizontal: t.spacing.lg, paddingVertical: t.spacing.md, backgroundColor: t.colors.accent, borderRadius: t.borderRadius.round, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: t.spacing.sm },
    secondary: { backgroundColor: t.colors.surface, borderWidth: t.layout.stroke, borderColor: t.colors.border },
    actionText: { fontSize: t.typography.sizes.body, fontWeight: t.typography.weight.medium, letterSpacing: t.typography.tracking.lead, color: t.colors.onAccent, flexShrink: 1, textAlign: 'center' },
    secondaryText: { color: t.colors.textPrimary },
    disabled: { opacity: t.opacity.disabled },
    pressed: { opacity: t.opacity.pressed },
    error: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, borderWidth: t.layout.stroke, borderColor: t.colors.error, borderRadius: t.borderRadius.md, paddingLeft: t.spacing.md },
    errorText: { flex: 1, fontSize: t.typography.sizes.small, color: t.colors.error, lineHeight: t.layout.lineHeight, paddingVertical: t.spacing.sm },
    // Not a control, so it needs no touch height: it sits in a caption's line without pushing anything.
    busy: { minHeight: t.layout.lineHeight, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: t.spacing.sm },
    busyText: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary },
    empty: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: t.spacing.md, paddingHorizontal: t.spacing.lg },
    segmented: { flexDirection: 'row', padding: t.spacing.xs, gap: t.spacing.xs, borderRadius: t.borderRadius.round, backgroundColor: t.colors.surface },
    segment: { flex: 1, minHeight: t.layout.touch, alignItems: 'center', justifyContent: 'center', paddingHorizontal: t.spacing.md, borderRadius: t.borderRadius.round },
    segmentChosen: { backgroundColor: t.colors.accentSoft },
    segmentText: { fontSize: t.typography.sizes.small, fontWeight: t.typography.weight.medium, color: t.colors.textSecondary },
    segmentTextChosen: { color: t.colors.accent },
    emptyTitle: { fontSize: t.typography.sizes.h2, letterSpacing: t.typography.tracking.title, color: t.colors.textPrimary, fontWeight: t.typography.weight.medium, textAlign: 'center' },
    emptyBody: { fontSize: t.typography.sizes.body, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight, textAlign: 'center', maxWidth: t.layout.emptyMax },
    iconButton: { minWidth: t.layout.touch, minHeight: t.layout.touch, alignItems: 'center', justifyContent: 'center', borderRadius: t.borderRadius.md },
    avoider: { flex: 1, backgroundColor: t.colors.overlay },
    pageAvoider: { backgroundColor: t.colors.background },
    backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: t.spacing.md },
    sheet: { width: '100%', maxWidth: t.layout.sheetMax, maxHeight: '90%', backgroundColor: t.colors.background, borderRadius: t.borderRadius.lg, borderWidth: t.layout.stroke, borderColor: t.colors.border, overflow: 'hidden' },
    pageBackdrop: { padding: 0 },
    page: { flex: 1, maxHeight: '100%', borderRadius: 0, borderWidth: 0 },
    sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: t.spacing.md, borderBottomWidth: t.layout.stroke, borderColor: t.colors.border },
    title: { fontSize: t.typography.sizes.h2, fontWeight: t.typography.weight.bold, color: t.colors.textPrimary, flexShrink: 1 },
    sheetBody: { padding: t.spacing.lg, gap: t.spacing.lg },
});

