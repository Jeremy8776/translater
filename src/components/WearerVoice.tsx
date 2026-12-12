import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { RecognitionService } from '../services/recognitionService';
import { SpeakerProfileService } from '../services/speakerProfileService';
import { PreferencesService } from '../services/preferencesService';
import { CANCELLED, enrolWearer, ENROLMENT_SENTENCES } from '../services/wearerEnrolment';
import { Voiceprint } from '../services/speakerVerification';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { Action } from './Controls';
import { RowActions, SettingRow } from './SettingsParts';

/** Ordinary sentences, long enough for the voice model to measure each one. */
const SCRIPT = [
    'Thank you for having me, the food looks wonderful.',
    'I arrived on Monday and I am staying for two weeks.',
    'Could you say that again a little more slowly, please?',
    'We are hoping to come back again in October.',
];

/**
 * Teaches Listen the wearer's voice, so it stops translating their own words into their ear.
 * Without a taught voice Listen behaves as before: everything heard is treated as someone else.
 */
export function WearerVoice() {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const service = useRef(new RecognitionService()).current;
    const mounted = useRef(true);
    const cancel = useRef<AbortController | null>(null);
    const [profile, setProfile] = useState<Voiceprint | null>(null);
    const [ready, setReady] = useState(false);
    const [heard, setHeard] = useState<number | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        mounted.current = true;
        void SpeakerProfileService.load().then(stored => { if (mounted.current) setProfile(stored); });
        void Promise.all([service.sentenceReady(), service.speakerReady()])
            .then(([sentence, speaker]) => { if (mounted.current) setReady(sentence && speaker); })
            .catch(() => undefined);
        return () => { mounted.current = false; cancel.current?.abort(); void service.stop(); };
    }, [service]);

    const teach = useCallback(async () => {
        setError(''); setHeard(0);
        try {
            const processing = await PreferencesService.getMicrophoneProcessing();
            cancel.current = new AbortController();
            const taught = await enrolWearer(service, { processing, signal: cancel.current.signal, onProgress: count => { if (mounted.current) setHeard(count); } });
            await SpeakerProfileService.save(taught);
            if (mounted.current) setProfile(taught);
        } catch (failure) {
            const message = failure instanceof Error ? failure.message : 'Your voice could not be learnt. Please retry.';
            if (mounted.current && message !== CANCELLED) setError(message);
        } finally { if (mounted.current) setHeard(null); }
    }, [service]);

    const forget = useCallback(() => {
        setError('');
        void SpeakerProfileService.clear().then(() => { if (mounted.current) setProfile(null); })
            .catch(failure => { if (mounted.current) setError(failure instanceof Error ? failure.message : 'Could not remove your voice.'); });
    }, []);

    const teaching = heard !== null;
    const detail = teaching ? `Read these aloud, with a pause between each. Heard ${heard} of ${ENROLMENT_SENTENCES}.`
        : !ready ? 'Needs the sentence accuracy and voice identity packs.'
        : profile ? `Taught on ${new Date(profile.createdAt).toLocaleDateString('en-GB')}. Listen does not play your own words back to you.`
        : 'Not taught. Listen translates everything it hears, including you.';
    return <SettingRow title="Your voice" detail={detail} live={teaching} error={error}
        trailing={teaching ? <Action compact secondary label="Cancel" accessibilityLabel="Cancel teaching my voice" onPress={() => cancel.current?.abort()} />
            : !profile ? <Action compact secondary disabled={!ready} label="Teach" accessibilityLabel="Teach my voice" onPress={() => void teach()} /> : undefined}>
        {teaching && SCRIPT.map(line => <Text key={line} style={styles.script}>{line}</Text>)}
        {!!profile && !teaching && <RowActions>
            <Action compact secondary disabled={!ready} label="Teach again" accessibilityLabel="Teach my voice again" onPress={() => void teach()} />
            <Action compact secondary label="Forget" accessibilityLabel="Forget my voice" onPress={forget} />
        </RowActions>}
    </SettingRow>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
    script: { fontSize: t.typography.sizes.body, color: t.colors.textPrimary, lineHeight: t.layout.lineHeight },
});
