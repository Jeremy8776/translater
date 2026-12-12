import React, { createContext, useContext, useState, useMemo } from 'react';
import { useWindowDimensions } from 'react-native';
import { THEME, ThemeMode } from '../theme/theme';

interface ThemeContextType {
    mode: ThemeMode;
    setMode: (mode: ThemeMode) => void;
    theme: ReturnType<typeof THEME>;
    isPortrait: boolean;
    width: number;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    // An explicit in-app choice must not be overwritten by OS theme events.
    const [mode, setMode] = useState<ThemeMode>('dark');

    const { width, height } = useWindowDimensions();

    const isPortrait = height > width;

    const theme = useMemo(() => THEME(mode), [mode]);

    const value = useMemo(() => ({
        mode,
        setMode,
        theme,
        isPortrait,
        width,
    }), [mode, theme, isPortrait, width]);

    return (
        <ThemeContext.Provider value={value}>
            {children}
        </ThemeContext.Provider>
    );
};

export const useAppTheme = () => {
    const context = useContext(ThemeContext);
    if (!context) {
        throw new Error('useAppTheme must be used within a ThemeProvider');
    }
    return context;
};
