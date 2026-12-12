import React from 'react';
import { useAppTheme } from '../theme/ThemeContext';
import { Collapsible, Sheet } from './Controls';
import { Chips, Section, SettingRow, SwitchRow } from './SettingsParts';
import { AudioProbe } from './AudioProbe';
import { OfflineRecognition } from './OfflineRecognition';
import { MicrophoneProcessingChoice } from './MicrophoneProcessingChoice';
import { OfflineTranslation } from './OfflineTranslation';
import { OfflineVoices } from './OfflineVoices';
import { WearerVoice } from './WearerVoice';
import { VoicePicker, VoiceSettings } from './VoiceSelector';
import { RecognitionSpike } from './RecognitionSpike';
import { AUDIO_PROBE_ENABLED } from '../services/audioProbeService';

interface Props {
    isVisible: boolean; onClose: () => void;
    leftLang: string; rightLang: string; autoSpeak: boolean; onAutoSpeakChange: (value: boolean) => void;
    onConfigurationChange: () => void;
    silenceWindowMs: number; onSilenceWindowChange: (value: number) => void;
}

/** Offered pause lengths. A conversational pause is far longer than Android's default. */
const SILENCE_CHOICES = [15000, 30000, 60000, 90000, 120000, 180000];

/**
 * Settings, as labelled cards of rows (`SettingsParts.tsx`), in the order a new user needs them:
 * what to download, who speaks, their own voice, then the take turns options and appearance.
 * Diagnostics are collapsed at the end, and a collapsed group does not mount its tools.
 * Nothing mounts while the page is closed, so no check or download runs behind it.
 * It opens as a full-screen page on the app background, not a sheet over a dimmed screen.
 */
export function SettingsModal(props: Props) {
    const { mode, setMode } = useAppTheme();
    return <Sheet page visible={props.isVisible} title="Settings" onClose={props.onClose}>
        {props.isVisible && <>
            <Section title="Offline packs">
                <OfflineRecognition />
                <OfflineTranslation leftLang={props.leftLang} rightLang={props.rightLang} />
            </Section>

            <Section title="Voices">
                <OfflineVoices leftLang={props.leftLang} rightLang={props.rightLang} />
                <VoiceSettings languages={[props.leftLang, props.rightLang]} />
            </Section>

            <Section title="Listen">
                <WearerVoice />
            </Section>

            <Section title="Take turns">
                <SwitchRow title="Read translations aloud" value={props.autoSpeak} onChange={props.onAutoSpeakChange} />
                <SettingRow title="Pause before a turn ends">
                    <Chips label="Pause before a turn ends" value={props.silenceWindowMs} onChange={props.onSilenceWindowChange}
                        options={SILENCE_CHOICES.map(value => ({ value, label: describePause(value) }))} />
                </SettingRow>
                <VoicePicker language={props.leftLang} settingKey="turns:self" title="Your voice" />
                <VoicePicker language={props.rightLang} settingKey="turns:other" title="Their voice" />
            </Section>

            <Section title="Appearance">
                <SwitchRow title="Dark appearance" value={mode === 'dark'} onChange={value => setMode(value ? 'dark' : 'light')} />
            </Section>

            <Section>
                <Collapsible title="Developer tools">
                    <MicrophoneProcessingChoice />
                    {AUDIO_PROBE_ENABLED && <AudioProbe />}
                    <RecognitionSpike />
                </Collapsible>
            </Section>
        </>}
    </Sheet>;
}

/** A pause length short enough for a chip: "30 s", "1 min", "1.5 min". */
function describePause(value: number): string {
    if (value < 60000) return `${Math.round(value / 1000)} s`;
    const minutes = value / 60000;
    return `${Number.isInteger(minutes) ? minutes : minutes.toFixed(1)} min`;
}
