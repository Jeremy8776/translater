/**
 * Unified Theme System
 * Supports Light/Dark modes and provides responsive tokens.
 * Philosophy: "Less, but better".
 */

export type ThemeMode = 'light' | 'dark';

export const COLORS = {
    light: {
        background: '#F0F0F0',
        surface: '#FFFFFF',
        textPrimary: '#1A1A1A',
        textSecondary: '#666666',
        accent: '#7041D9',
        onAccent: '#FFFFFF',
        accentSoft: '#EEE8FB',
        accentDark: '#6D28D9',
        counterpart: '#9A4E17',
        counterpartSoft: '#F8E8DC',
        border: '#D1D1D1',
        borderStrong: '#A8A8A8',
        success: '#4CAF50',
        error: '#E53935',
        errorDark: '#C62828',
        transparentBlack: 'rgba(0,0,0,0.05)',
        shadow: '#000000',
        white: '#FFFFFF',
        overlay: 'rgba(0,0,0,0.5)',
        transparent: 'transparent',
    },
    dark: {
        background: '#0D0D0F',
        surface: '#18171C',
        textPrimary: '#F5F5F5',
        textSecondary: '#AAA7B0',
        accent: '#B99BFF', // Keep the purple identity readable on charcoal.
        onAccent: '#211335',
        accentSoft: '#2B2339',
        accentDark: '#6D28D9',
        counterpart: '#FFB878',
        counterpartSoft: '#33251B',
        border: '#302E36',
        borderStrong: '#56515F',
        success: '#81C784',
        error: '#EF5350',
        errorDark: '#C62828',
        transparentBlack: 'rgba(255,255,255,0.05)',
        shadow: '#000000',
        white: '#FFFFFF',
        overlay: 'rgba(0,0,0,0.5)',
        transparent: 'transparent',
    }
};

export const THEME = (mode: ThemeMode = 'dark') => ({
    colors: COLORS[mode],
    spacing: {
        xs: 4,
        sm: 8,
        md: 16,
        lg: 24,
        xl: 32,
        xxl: 48,
    },
    typography: {
        // No custom face is bundled, so the platform font is used deliberately rather than
        // by accident. On a phone read across a table, the system face is the legible one.
        sizes: {
            h1: 32,
            // The spoken line is the whole point of the screen and is read across a table,
            // so it outranks every other size here.
            speech: 28,
            h2: 24,
            lead: 21,
            body: 16,
            caption: 12,
            small: 14,
            display: 40,
        },
        /**
         * Large text set at default tracking reads loose and web-like. Tightening display
         * sizes and opening up the smallest labels is most of what separates considered
         * typography from default typography.
         */
        tracking: {
            display: -1.1,
            title: -0.6,
            lead: -0.3,
            label: 0.6,
        },
        weight: {
            regular: '400' as const,
            medium: '500' as const,
            bold: '700' as const,
            black: '900' as const,
        },
    },
    borderRadius: {
        sm: 4,
        md: 12,
        lg: 20,
        round: 100,
    },
    layout: { contentMax: 1040, sheetMax: 560, wideBreakpoint: 800, touch: 48, icon: 22, stroke: 1, lineHeight: 24, emptyMax: 420, conversationMax: 380 },
    // `live` marks words still being spoken, in the accent colour.
    opacity: { disabled: 0.45, pressed: 0.75, muted: 0.6, live: 0.8 },
    shadows: {
        none: 'none',
        subtile: mode === 'light'
            ? '0px 2px 4px rgba(0, 0, 0, 0.05)'
            : '0px 2px 4px rgba(0, 0, 0, 0.5)',
    }
});

export type AppTheme = ReturnType<typeof THEME>;
