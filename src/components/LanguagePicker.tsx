import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LANGUAGES } from '../config/languages';
import { Sheet } from './Controls';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';

/**
 * Search names and native scripts; choosing the opposite language swaps the pair in the parent.
 * `speech` is true in Listen and Face to face, where languages the phone cannot hear are marked Type only.
 */
export function LanguagePicker({ side, value, speech, onSelect, onClose }: { side: 'you' | 'them' | null; value: string; speech?: boolean; onSelect: (id: string) => void; onClose: () => void }) {
    const [search, setSearch] = useState('');
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const matches = LANGUAGES.filter(language => (language.name + language.nativeName).toLowerCase().includes(search.trim().toLowerCase()));
    return <Sheet visible={side !== null} title={side === 'you' ? 'Your language' : 'Their language'} onClose={() => { setSearch(''); onClose(); }}>
        <TextInput accessibilityLabel="Search languages" placeholder="Search languages" placeholderTextColor={theme.colors.textSecondary}
            value={search} onChangeText={setSearch} style={styles.search} autoCorrect={false} />
        <View>
            {matches.map(language => <Pressable key={language.id} accessibilityRole="button" accessibilityLabel={speech && !language.speech ? `${language.name}, Type only` : language.name}
                accessibilityState={{ selected: value === language.id }} style={styles.row} onPress={() => { setSearch(''); onSelect(language.id); }}>
                <View style={styles.names}><Text style={styles.name}>{language.name}</Text><Text style={styles.native}>{language.nativeName}{speech && !language.speech ? ' · Type only' : ''}</Text></View>
                {value === language.id && <Ionicons name="checkmark" size={theme.layout.icon} color={theme.colors.accent} />}
            </Pressable>)}
            {matches.length === 0 && <Text style={styles.native}>No matching languages. Try English, Chinese or another language from the list.</Text>}
        </View>
    </Sheet>;
}
const createStyles = (t: AppTheme) => StyleSheet.create({
    search: { minHeight: t.layout.touch, padding: t.spacing.md, color: t.colors.textPrimary, backgroundColor: t.colors.surface, borderRadius: t.borderRadius.md, borderWidth: t.layout.stroke, borderColor: t.colors.border, fontSize: t.typography.sizes.body },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: t.spacing.md, minHeight: t.layout.touch, borderBottomWidth: t.layout.stroke, borderColor: t.colors.border },
    names: { gap: t.spacing.xs, flexShrink: 1 },
    name: { fontSize: t.typography.sizes.body, color: t.colors.textPrimary, fontWeight: t.typography.weight.medium },
    native: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight },
});

