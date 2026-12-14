import { StyleSheet } from 'react-native';
import { AppTheme } from '../theme/theme';

/** Shared layout measurements keep the phone and wide split layouts consistent. */
export const createStyles = (t: AppTheme, wide: boolean) => StyleSheet.create({
    root: { flex: 1, backgroundColor: t.colors.background },
    safe: { flex: 1 },
    shell: { flex: 1, width: '100%', maxWidth: t.layout.contentMax, alignSelf: 'center', paddingHorizontal: wide ? t.spacing.xl : t.spacing.md },
    header: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, paddingTop: t.spacing.md, paddingBottom: t.spacing.sm },
    modes: { flex: 1, flexDirection: 'row', alignItems: 'center', padding: t.spacing.xs, gap: t.spacing.xs, borderRadius: t.borderRadius.round, backgroundColor: t.colors.surface },
    mode: { width: t.layout.touch, minHeight: t.layout.touch, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: t.spacing.xs, borderRadius: t.borderRadius.round },
    modeActive: { backgroundColor: t.colors.accentSoft },
    // The chosen mode takes the rest of the pill for its name; the others keep a 48 point square.
    modeWide: { flex: 1, width: undefined, paddingHorizontal: t.spacing.sm },
    modeText: { fontSize: t.typography.sizes.small, fontWeight: t.typography.weight.medium, color: t.colors.textSecondary },
    modeTextActive: { color: t.colors.accent },
    workspace: { flex: 1, flexDirection: wide ? 'row' : 'column', minHeight: 0, gap: wide ? t.spacing.xl : 0 },
    sidebar: { width: wide ? '32%' : '100%', paddingTop: t.spacing.sm },
    main: { flex: 1, minHeight: 0, paddingTop: t.spacing.md, gap: t.spacing.sm },
    languagePair: { flexDirection: wide ? 'column' : 'row', gap: t.spacing.lg, alignItems: wide ? 'stretch' : 'center' },
    language: { flex: wide ? undefined : 1, minWidth: 0, paddingVertical: t.spacing.sm, minHeight: t.layout.touch, gap: t.spacing.xs, justifyContent: 'center' },
    languageRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.spacing.xs },
    languageName: { color: t.colors.textPrimary, fontSize: t.typography.sizes.lead, fontWeight: t.typography.weight.medium, letterSpacing: t.typography.tracking.lead, flexShrink: 1 },
    label: { color: t.colors.textSecondary, fontSize: t.typography.sizes.caption, letterSpacing: t.typography.tracking.label, textTransform: 'uppercase' },
    swap: { alignSelf: 'center' },
    conversation: { flex: 1, minHeight: 0 },
    controls: { paddingBottom: t.spacing.sm, gap: t.spacing.md },
    status: { minHeight: t.layout.touch, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: t.spacing.sm },
    caption: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, textAlign: 'center', lineHeight: t.layout.lineHeight },
    // One pill holds the direction, the text and the send button: the only outlined control on the screen.
    composer: { flexDirection: 'row', alignItems: 'flex-end', gap: t.spacing.sm, paddingLeft: t.spacing.xs, paddingRight: t.spacing.xs, borderWidth: t.layout.stroke, borderColor: t.colors.border, backgroundColor: t.colors.surface, borderRadius: t.layout.touch / 2 },
    direction: { minHeight: t.layout.touch, justifyContent: 'center', paddingHorizontal: t.spacing.sm, borderRadius: t.borderRadius.round },
    directionText: { fontSize: t.typography.sizes.caption, fontWeight: t.typography.weight.medium, letterSpacing: t.typography.tracking.label, color: t.colors.accent },
    input: { flex: 1, minWidth: 0, minHeight: t.layout.touch, maxHeight: t.layout.touch * 3, color: t.colors.textPrimary, fontSize: t.typography.sizes.body, paddingVertical: t.spacing.sm + t.spacing.xs, textAlignVertical: 'center' },
    disabled: { opacity: t.opacity.disabled },
    pressed: { opacity: t.opacity.pressed },
});
