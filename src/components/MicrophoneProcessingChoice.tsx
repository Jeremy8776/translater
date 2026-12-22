import React, { useEffect, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { DEFAULT_MICROPHONE_PROCESSING, MICROPHONE_PROCESSING, MicrophoneProcessing } from '../config/microphone';
import { KeptLog } from '../services/keptLog';
import { PreferencesService } from '../services/preferencesService';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { Action } from './Controls';

const LABELS: Record<MicrophoneProcessing, { name: string; hint: string }> = {
    call: { name: 'Phone call processing', hint: 'Silent on the S24 outside calls.' },
    speech: { name: 'App echo cancellation', hint: 'Recommended. The app removes its own spoken translations and boosts quiet voices.' },
    echo: { name: 'App + Android echo cancellation', hint: 'Both cancellers. On the S24 this muted people who talked while the phone spoke.' },
    standard: { name: 'Standard microphone', hint: 'Ordinary recording input.' },
    stereo: { name: 'Two microphones', hint: 'Standard input in stereo. Saved recordings keep both microphones for testing.' },
    'video-stereo': { name: 'Two video microphones', hint: 'Video recording input in stereo. Saved recordings keep both channels.' },
    'raw-stereo': { name: 'Two raw microphones', hint: 'Unprocessed input in stereo, where the phone allows it. Saved recordings keep both.' },
    file: { name: 'Test recording', hint: 'Plays a pushed WAV into recognition instead of the microphone. Translations are not spoken.' },
};

/** Lets the capture path be compared on real speech; it applies from the next start. */
export function MicrophoneProcessingChoice() {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const [choice, setChoice] = useState<MicrophoneProcessing>(DEFAULT_MICROPHONE_PROCESSING);
    const [record, setRecord] = useState(false);
    const [kept, setKept] = useState('');
    useEffect(() => {
        let active = true;
        void PreferencesService.getMicrophoneProcessing().then(value => { if (active) setChoice(value); });
        void PreferencesService.getRecordSessions().then(value => { if (active) setRecord(value); });
        void KeptLog.summary().then(value => { if (active) setKept(value); });
        return () => { active = false; };
    }, []);
    const next = () => {
        const value = MICROPHONE_PROCESSING[(MICROPHONE_PROCESSING.indexOf(choice) + 1) % MICROPHONE_PROCESSING.length];
        setChoice(value);
        void PreferencesService.setMicrophoneProcessing(value);
    };
    return <View style={styles.section}>
        <Text style={styles.heading}>Microphone processing</Text>
        <Action secondary label={`Processing: ${LABELS[choice].name}`} icon="mic-outline" onPress={next} />
        <Text style={styles.hint}>{LABELS[choice].hint} Applies from the next start.</Text>
        <View style={styles.row}>
            <View style={styles.textGroup}>
                <Text style={styles.body}>Save audio for replay testing</Text>
                <Text style={styles.hint}>Sound, words and a timing log stay on this phone until copied over USB. Nothing is uploaded or expires.</Text>
                {!!kept && <Text style={styles.hint}>{kept}</Text>}
            </View>
            <Switch accessibilityLabel="Save audio for replay testing" value={record}
                onValueChange={value => { setRecord(value); void PreferencesService.setRecordSessions(value); void KeptLog.keep(value); }}
                trackColor={{ true: theme.colors.accent, false: theme.colors.border }} />
        </View>
    </View>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
    section: { gap: t.spacing.md },
    heading: { fontSize: t.typography.sizes.body, fontWeight: t.typography.weight.bold, color: t.colors.textPrimary },
    hint: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight },
    body: { fontSize: t.typography.sizes.body, color: t.colors.textPrimary },
    row: { flexDirection: 'row', gap: t.spacing.md, alignItems: 'center', justifyContent: 'space-between', paddingVertical: t.spacing.sm },
    textGroup: { flex: 1, gap: t.spacing.xs },
});
