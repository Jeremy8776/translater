import React from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';

/**
 * The shared shapes of Settings: a labelled card of rows, so every setting reads the same way.
 *
 * Invariant: a row draws its own top hairline and the card clips the first one. Rows therefore
 * separate correctly even when several components each add rows to one card, which a divider
 * placed between a card's direct children could not do.
 */

/** A labelled card. Children are rows (`SettingRow`, `SwitchRow`, `Collapsible`). */
export function Section({ title, children }: { title?: string; children: React.ReactNode }) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    return <View style={styles.section}>
        {!!title && <Text accessibilityRole="header" style={styles.label}>{title}</Text>}
        <View style={styles.card}><View style={styles.rows}>{children}</View></View>
    </View>;
}

interface RowProps {
    title: string; detail?: string;
    /** Announce the detail when it changes, for progress. */
    live?: boolean;
    /** Shown in the error colour and announced as an alert. */
    error?: string;
    /** The control at the row's end: a switch, a compact action or `Ready`. */
    trailing?: React.ReactNode;
    /** Wider content under the text, such as chips or full-width actions. */
    children?: React.ReactNode;
}

/** One setting: what it is, its state in a short line, and one control at the end. */
export function SettingRow({ title, detail, live, error, trailing, children }: RowProps) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    return <View style={styles.row}>
        <View style={styles.line}>
            <View style={styles.text}>
                <Text style={styles.title}>{title}</Text>
                {!!detail && <Text accessibilityLiveRegion={live ? 'polite' : 'none'} style={styles.detail}>{detail}</Text>}
                {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
            </View>
            {trailing}
        </View>
        {children}
    </View>;
}

/** A row whose control is a switch, named for screen readers by its title. */
export function SwitchRow({ title, detail, value, onChange }: { title: string; detail?: string; value: boolean; onChange: (value: boolean) => void }) {
    const { theme } = useAppTheme();
    return <SettingRow title={title} detail={detail} trailing={
        <Switch accessibilityLabel={title} value={value} onValueChange={onChange}
            trackColor={{ true: theme.colors.accent, false: theme.colors.border }} />} />;
}

/** The end of a row for something already installed. */
export function Ready({ label = 'On this phone' }: { label?: string }) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    return <View accessible accessibilityLabel={label} style={styles.ready}>
        <Ionicons name="checkmark-circle" size={theme.layout.icon} color={theme.colors.success} />
    </View>;
}

interface ChipsProps<T> { label: string; options: { value: T; label: string; hint?: string }[]; value: T; onChange: (value: T) => void; disabled?: boolean; }

/** A few fixed choices shown together, so none is hidden behind repeated taps. */
export function Chips<T extends string | number>({ label, options, value, onChange, disabled }: ChipsProps<T>) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    return <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.chips}>
        {options.map(option => {
            const chosen = option.value === value;
            return <Pressable key={String(option.value)} accessibilityRole="radio" accessibilityLabel={option.label} accessibilityHint={option.hint}
                accessibilityState={{ checked: chosen, disabled: Boolean(disabled) }} disabled={disabled} onPress={() => onChange(option.value)}
                style={({ pressed }) => [styles.chip, chosen && styles.chipChosen, disabled && !chosen && styles.disabled, pressed && styles.pressed]}>
                <Text style={[styles.chipText, chosen && styles.chipTextChosen]}>{option.label}</Text>
            </Pressable>;
        })}
    </View>;
}

/** Two or more compact actions under a row's text. */
export function RowActions({ children }: { children: React.ReactNode }) {
    const { theme } = useAppTheme();
    return <View style={createStyles(theme).actions}>{children}</View>;
}

/** "42% of 200 MB", or a start message before the first byte is counted. */
export function describeProgress(progress: { done: number; total: number } | null): string {
    if (!progress || progress.total <= 0) return 'Starting. Keep Settings open.';
    const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);
    return `${Math.floor(progress.done * 100 / progress.total)}% of ${megabytes(progress.total)} MB. Keep Settings open.`;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
    section: { gap: t.spacing.sm },
    label: { fontSize: t.typography.sizes.caption, letterSpacing: t.typography.tracking.label, textTransform: 'uppercase', color: t.colors.textSecondary, paddingHorizontal: t.spacing.xs },
    card: { backgroundColor: t.colors.surface, borderRadius: t.borderRadius.md, borderWidth: t.layout.stroke, borderColor: t.colors.border, overflow: 'hidden' },
    rows: { marginTop: -t.layout.stroke },
    row: { borderTopWidth: t.layout.stroke, borderColor: t.colors.border, paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.sm, gap: t.spacing.sm, minHeight: t.layout.touch + t.spacing.sm, justifyContent: 'center' },
    line: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.md },
    text: { flex: 1, gap: t.spacing.xs / 2 },
    title: { fontSize: t.typography.sizes.body, color: t.colors.textPrimary },
    detail: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary },
    error: { fontSize: t.typography.sizes.small, color: t.colors.error },
    ready: { minWidth: t.layout.touch, alignItems: 'center' },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm, paddingBottom: t.spacing.xs },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.sm, paddingBottom: t.spacing.xs },
    chip: { minHeight: t.layout.touch, minWidth: t.layout.touch, paddingHorizontal: t.spacing.md, borderRadius: t.borderRadius.round, borderWidth: t.layout.stroke, borderColor: t.colors.border, alignItems: 'center', justifyContent: 'center' },
    chipChosen: { backgroundColor: t.colors.accentSoft, borderColor: t.colors.accent },
    chipText: { fontSize: t.typography.sizes.small, color: t.colors.textPrimary },
    chipTextChosen: { color: t.colors.accent, fontWeight: t.typography.weight.medium },
    disabled: { opacity: t.opacity.disabled },
    pressed: { opacity: t.opacity.pressed },
});
