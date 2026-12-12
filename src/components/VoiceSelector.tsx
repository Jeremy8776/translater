import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PreferencesService } from '../services/preferencesService';
import { previewSpeaker, speakersFor } from '../services/voiceCatalogue';
import { automaticSpeaker, Gender, Speaker, voiceKey } from '../config/voiceChoice';
import { speakerOf } from '../config/voiceNames';
import { getLanguage, languageCode } from '../config/languages';
import { Collapsible } from './Controls';
import { SettingRow, SwitchRow } from './SettingsParts';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';

/**
 * Voices in Settings: one switch for the cloud, then who speaks for women and for men in each language.
 *
 * Every row is a person, not an engine ID. The same speaker exists on the phone and in Google's cloud, so the
 * switch decides only where the voice is made; the choice of who speaks is made once (src/config/voiceChoice.ts).
 * The cloud is off unless switched on, because with it on translated text leaves the phone to be spoken.
 */
export function VoiceSettings({ languages }: { languages: string[] }) {
    const [cloud, setCloud] = useState<boolean | null>(null);
    useEffect(() => {
        let active = true;
        void PreferencesService.getCloudVoices().then(value => { if (active) setCloud(value); });
        return () => { active = false; };
    }, []);
    const change = useCallback((value: boolean) => { setCloud(value); void PreferencesService.setCloudVoices(value); }, []);
    if (cloud === null) return null;
    return <>
        {[...new Set(languages)].flatMap(language => (['female', 'male'] as Gender[]).map(gender =>
            <GenderVoice key={`${language}:${gender}`} language={language} gender={gender} cloud={cloud} />))}
        <SwitchRow title="Cloud voices when online" value={cloud} onChange={change} detail={cloud
            ? 'With internet, translated text is sent to Google and spoken in higher quality. Otherwise this phone speaks.'
            : 'Off. Every voice is made on this phone and nothing is sent anywhere.'} />
    </>;
}

/** Who speaks for one gender in one language. */
function GenderVoice({ language, gender, cloud }: { language: string; gender: Gender; cloud: boolean }) {
    const code = languageCode(language).toLowerCase();
    const name = getLanguage(language)?.name ?? language;
    const title = `${name} · ${gender === 'female' ? 'Women' : 'Men'}`;
    // Voices nobody measured may be anyone, so they are offered to both, under "More voices".
    const offered = useCallback((speaker: Speaker) => speaker.gender === gender || speaker.gender === 'unknown', [gender]);
    const automatic = useCallback((speakers: Speaker[]) => automaticSpeaker(speakers, code, gender), [code, gender]);
    return <SpeakerPicker language={language} settingKey={voiceKey(code, gender)} title={title} cloud={cloud} offered={offered} automatic={automatic} />;
}

/**
 * One voice for one language, for take turns, where nobody's gender is judged: the same people, names and
 * previews as the menus above, on the same speech path, so the cloud switch and neural voices apply here too.
 */
export function VoicePicker({ language, settingKey, title }: { language: string; settingKey: string; title: string }) {
    const [cloud, setCloud] = useState<boolean | null>(null);
    useEffect(() => {
        let active = true;
        void PreferencesService.getCloudVoices().then(value => { if (active) setCloud(value); });
        return () => { active = false; };
    }, []);
    if (cloud === null) return null;
    return <SpeakerPicker language={language} settingKey={settingKey} title={title} cloud={cloud} />;
}

interface PickerProps {
    language: string; settingKey: string; title: string; cloud: boolean;
    offered?: (speaker: Speaker) => boolean;
    /** Who "Automatic" means on this phone, when that is known. */
    automatic?: (speakers: Speaker[]) => Speaker | undefined;
}

/** A collapsed line naming the current speaker; open, the short list, then the rest under "More voices". */
function SpeakerPicker({ language, settingKey, title, cloud, offered, automatic }: PickerProps) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const [speakers, setSpeakers] = useState<Speaker[] | null>(null);
    const [selected, setSelected] = useState('');
    const [playing, setPlaying] = useState('');

    useEffect(() => {
        let active = true;
        void Promise.all([speakersFor(language, cloud), PreferencesService.getChosenVoices()]).then(([listed, saved]) => {
            if (!active) return;
            setSpeakers(offered ? listed.filter(offered) : listed);
            // Older builds stored an engine ID; the speaker behind it is the same choice.
            setSelected(speakerOf(saved[settingKey] ?? ''));
        }).catch(() => { if (active) setSpeakers([]); });
        return () => { active = false; };
    }, [language, settingKey, cloud, offered]);

    const preview = useCallback(async (speaker: Speaker) => {
        setPlaying(speaker.key);
        try { await previewSpeaker(language, speaker.key, cloud); }
        catch { /* a voice that will not speak is one worth not choosing */ }
        finally { setPlaying(current => (current === speaker.key ? '' : current)); }
    }, [language, cloud]);

    const choose = useCallback((key: string) => {
        setSelected(key);
        void PreferencesService.setVoiceSetting(settingKey, key);
    }, [settingKey]);

    if (!speakers) return <SettingRow title={title} detail="Checking…" />;
    if (!speakers.length) return <SettingRow title={title} detail="No voices installed." />;

    const picked = speakers.find(speaker => speaker.key === selected);
    const usual = automatic?.(speakers);
    // A choice always stays in sight, even when it comes from "More voices".
    const short = speakers.filter(speaker => speaker.main || speaker.key === selected);
    const more = speakers.filter(speaker => !speaker.main && speaker.key !== selected);
    const row = (speaker: Speaker) => <Row key={speaker.key} name={speaker.name} detail={speaker.detail}
        chosen={speaker.key === selected} playing={playing === speaker.key}
        onSelect={() => choose(speaker.key)} onPreview={() => void preview(speaker)} />;
    return <Collapsible title={title} value={picked ? picked.name : usual ? `Automatic (${usual.name})` : 'Automatic'}>
        <View style={styles.group}>
            <Row name="Automatic" detail={usual ? `${usual.name}, chosen by the app` : 'Chosen by the phone'} chosen={!picked}
                playing={!!usual && playing === usual.key} onSelect={() => choose('')} onPreview={usual ? () => void preview(usual) : undefined} />
            {short.map(row)}
        </View>
        {more.length > 0 && <Collapsible title="More voices" value={String(more.length)}>
            <View style={styles.group}>{more.map(row)}</View>
        </Collapsible>}
    </Collapsible>;
}

interface RowProps { name: string; detail: string; chosen: boolean; playing: boolean; onSelect: () => void; onPreview?: () => void; }

function Row({ name, detail, chosen, playing, onSelect, onPreview }: RowProps) {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    return <View style={styles.row}>
        <Pressable accessibilityRole="radio" accessibilityState={{ selected: chosen }} style={styles.choice} onPress={onSelect}>
            <Ionicons name={chosen ? 'radio-button-on' : 'radio-button-off'} size={18}
                color={chosen ? theme.colors.accent : theme.colors.textSecondary} />
            <View style={styles.labels}>
                <Text style={[styles.name, chosen && styles.selected]}>{name}</Text>
                <Text style={styles.detail}>{detail}</Text>
            </View>
        </Pressable>
        {onPreview && <Pressable accessibilityRole="button" accessibilityLabel={`Hear ${name}`} onPress={onPreview} style={styles.play}>
            <Ionicons name={playing ? 'volume-high' : 'play-circle-outline'} size={22}
                color={playing ? theme.colors.accent : theme.colors.textSecondary} />
        </Pressable>}
    </View>;
}

const createStyles = (t: AppTheme) => StyleSheet.create({
    group: { gap: t.spacing.xs },
    row: { flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, minHeight: t.layout.touch },
    choice: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm },
    labels: { flex: 1 },
    name: { fontSize: t.typography.sizes.body, color: t.colors.textPrimary, flexShrink: 1 },
    selected: { color: t.colors.accent, fontWeight: t.typography.weight.medium },
    detail: { fontSize: t.typography.sizes.caption, color: t.colors.textSecondary },
    play: { width: t.layout.touch, height: t.layout.touch, alignItems: 'center', justifyContent: 'center' },
});
