import React, { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { OfflineSpeechService } from '../services/offlineSpeechService';
import { getLanguage } from '../config/languages';
import { Action } from './Controls';
import { Ready, SettingRow } from './SettingsParts';
import { NeuralVoicePack } from './NeuralVoicePack';

interface Props { leftLang: string; rightLang: string; }
interface VoiceStatus { language: string; voice: string | null; }

/**
 * Whether each language can be spoken with no network. Who speaks is chosen under Voices; naming a voice here
 * as well showed two different names for one setting. Refreshes after returning from Android settings.
 */
export function OfflineVoices({ leftLang, rightLang }: Props) {
    const [revision, setRevision] = useState(0);
    const [voices, setVoices] = useState<VoiceStatus[] | null>(null);
    const [error, setError] = useState('');
    const refresh = useCallback(() => setRevision(value => value + 1), []);
    useEffect(() => {
        let active = true;
        setVoices(null); setError('');
        void Promise.all([...new Set([leftLang, rightLang])].map(async language => ({
            language, voice: await OfflineSpeechService.check(language),
        }))).then(result => { if (active) setVoices(result); })
            .catch(() => { if (active) setError('Voices could not be checked. Update the Android build.'); });
        const subscription = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
        return () => { active = false; subscription.remove(); };
    }, [leftLang, rightLang, revision, refresh]);

    const missing = !!voices?.some(item => !item.voice);
    const summary = voices?.map(item => `${getLanguage(item.language)?.name || item.language} ${item.voice ? 'ready' : 'missing'}`).join(' · ');
    return <>
        <SettingRow title="Phone voices" error={error} detail={error ? undefined : summary ?? 'Checking…'}
            trailing={error ? <Action compact secondary label="Retry" accessibilityLabel="Check the phone voices again" onPress={refresh} />
                : missing ? <Action compact secondary label="Install" accessibilityLabel="Open Android speech settings" onPress={() => {
                    void OfflineSpeechService.openSettings().catch(() => setError('Open Text-to-speech in your phone’s Settings.'));
                }} /> : voices ? <Ready label="Ready" /> : undefined} />
        <NeuralVoicePack />
    </>;
}
