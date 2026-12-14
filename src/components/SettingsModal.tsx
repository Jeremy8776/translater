import React from 'react';
import { useAppTheme } from '../theme/ThemeContext';
import { Collapsible, Sheet } from './Controls';
import { Section, SwitchRow } from './SettingsParts';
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
}

/**
 * Settings, as labelled cards of rows (`SettingsParts.tsx`), in the order a new user needs them:
 * what is on the phone (downloads and voices installed), who speaks, Listen's own voice, Type, appearance.
 * Each card is named for the mode it changes. Diagnostics are collapsed at the end, and a collapsed group
 * does not mount its tools. Nothing mounts while the page is closed, so no check or download runs behind it.
 * It opens as a full-screen page on the app background, not a sheet over a dimmed screen.
 */
export function SettingsModal(props: Props) {
    const { mode, setMode } = useAppTheme();
    return <Sheet page visible={props.isVisible} title="Settings" onClose={props.onClose}>
        {props.isVisible && <>
            <Section title="On this phone">
                <OfflineRecognition />
                <OfflineTranslation leftLang={props.leftLang} rightLang={props.rightLang} />
                <OfflineVoices leftLang={props.leftLang} rightLang={props.rightLang} />
            </Section>

            <Section title="Voices">
                <VoiceSettings languages={[props.leftLang, props.rightLang]} />
            </Section>

            <Section title="Listen">
                <WearerVoice />
            </Section>

            <Section title="Type">
                <SwitchRow title="Read translations aloud" value={props.autoSpeak} onChange={props.onAutoSpeakChange} />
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
