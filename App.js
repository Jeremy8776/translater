import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from './src/theme/ThemeContext';
import TranslationScreen from './src/screens/TranslationScreen';

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <TranslationScreen />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
