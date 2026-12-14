import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { useAppTheme } from '../theme/ThemeContext';
import { useTranslation } from '../hooks/useTranslation';
import { Busy, ErrorNote, IconButton } from '../components/Controls';
import { SettingsModal } from '../components/SettingsModal';
import { ConversationMode, TypeOnlyNotice } from '../components/ConversationMode';
import { Conversation } from '../components/Conversation';
import { LanguagePicker } from '../components/LanguagePicker';
import { getLanguage, typeOnlyNotice } from '../config/languages';
import { createStyles } from './translationStyles';
import { PreferencesService } from '../services/preferencesService';
import { DEFAULT_SILENCE_WINDOW_MS } from '../services/sttService';
import { warmLlm } from '../services/engines/llmEngine';
import { setKeyboardLanguage } from '../services/keyboardLanguage';

type Mode = 'listen' | 'speaker' | 'face' | 'type';
type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** The ways to use the app are peers, so they sit side by side rather than behind one another. */
const MODES: { id: Mode; label: string; description: string; icon: IconName }[] = [
    { id: 'listen', label: 'Listen', description: 'What they say, translated into your headphones', icon: 'ear-outline' },
    { id: 'speaker', label: 'Speaker', description: 'What you say, spoken aloud in their language', icon: 'megaphone-outline' },
    { id: 'face', label: 'Face to face', description: 'Split screen for two people across a table', icon: 'people-outline' },
    { id: 'type', label: 'Type', description: 'Type a message', icon: 'keypad-outline' },
];

/** A wait shorter than this is not worth a spinner. */
const LOADING_DELAY_MS = 400;

/** Mode switch, languages, then the chosen mode. Everything else lives in Settings. */
export default function TranslationScreen() {
    const { theme, mode: themeMode, width } = useAppTheme();
    const wide = width >= theme.layout.wideBreakpoint;
    const styles = createStyles(theme, wide);
    const [mode, setMode] = useState<Mode>('listen');
    const [speakerOn, setSpeakerOn] = useState(true);
    const [leftLang, setLeftLang] = useState('ENGLISH');
    const [rightLang, setRightLang] = useState('CHINESE');
    const [autoSpeak, setAutoSpeak] = useState(true);
    const [settings, setSettings] = useState(false);
    const [picker, setPicker] = useState<'you' | 'them' | null>(null);
    const [draft, setDraft] = useState('');
    const latestDraft = useRef('');
    const [typeAsYou, setTypeAsYou] = useState(true);
    // While typing, the language pickers give way to the conversation; the composer's chip shows the direction.
    const [keyboardOpen, setKeyboardOpen] = useState(false);
    useEffect(() => {
        const shown = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
        const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
        return () => { shown.remove(); hidden.remove(); };
    }, []);
    const [silenceWindowMs, setSilenceWindowMs] = useState(DEFAULT_SILENCE_WINDOW_MS);
    // Restore the saved pause length once; a failure here falls back to the default.
    useEffect(() => { void PreferencesService.getSilenceWindowMs().then(setSilenceWindowMs); }, []);
    const changeSilenceWindow = (value: number) => {
        setSilenceWindowMs(value);
        void PreferencesService.setSilenceWindowMs(value);
    };
    const translation = useTranslation({ primaryLang: leftLang, secondaryLang: rightLang, autoSpeak, silenceWindowMs });
    // Every mode translates with the offline model, so load it now instead of making the first line wait for it.
    // The load can take seconds, so it is shown; a quick one (already loaded, or no model for this pair) is not,
    // because a spinner that flashes for a frame reads as a glitch.
    const [loadingModel, setLoadingModel] = useState(false);
    useEffect(() => {
        let current = true;
        const reveal = setTimeout(() => { if (current) setLoadingModel(true); }, LOADING_DELAY_MS);
        void warmLlm(leftLang, rightLang).finally(() => { clearTimeout(reveal); if (current) setLoadingModel(false); });
        return () => { current = false; clearTimeout(reveal); };
    }, [leftLang, rightLang]);
    const left = getLanguage(leftLang)!;
    const right = getLanguage(rightLang)!;
    const canUse = translation.isReady && translation.isConfigured;
    // Spanish, French and German have no speech recognition on the phone, so the speech modes say so instead of starting.
    const unspoken = typeOnlyNotice([leftLang, rightLang]);
    // A running conversation locks mode and languages: switching would end it and discard its transcript.
    const [conversationActive, setConversationActive] = useState(false);
    const busy = translation.isBusy || conversationActive;
    // A running Face to face conversation takes the whole screen: nothing else can be changed meanwhile, and both halves need the room.
    const immersive = conversationActive && mode === 'face';
    const idleWithHistory = !busy && translation.transcripts.length > 0;

    /** Swapping languages swaps the sides; voices follow the language, chosen once in Settings. */
    const swap = () => { setLeftLang(rightLang); setRightLang(leftLang); };
    const chooseLanguage = (id: string) => {
        if (picker === 'you') {
            if (id === rightLang) swap(); else setLeftLang(id);
        } else {
            if (id === leftLang) swap(); else setRightLang(id);
        }
        setPicker(null);
    };
    const openSettings = async () => { await translation.stop(); setSettings(true); };
    // A hardware Enter key submits twice before the emptied field renders, so sending reads the
    // draft from a ref that is emptied at once. The second submit then finds nothing to send.
    const changeDraft = (value: string) => { latestDraft.current = value; setDraft(value); };
    const submit = () => { const text = latestDraft.current; if (text.trim() && translation.translateText(text, typeAsYou)) changeDraft(''); };
    // The draft is translated while it is typed. Sending empties the field, which removes the preview.
    const { previewDraft, isConfigured } = translation;
    useEffect(() => { previewDraft(draft, typeAsYou); }, [previewDraft, draft, typeAsYou, leftLang, rightLang, isConfigured]);

    const modes = <View style={styles.modes} accessibilityRole="tablist">
        {MODES.map(item => {
            const active = item.id === mode;
            return <Pressable key={item.id} accessibilityRole="tab" accessibilityLabel={item.label} accessibilityHint={item.description}
                accessibilityState={{ selected: active, disabled: busy }} disabled={busy} onPress={() => setMode(item.id)}
                style={({ pressed }) => [styles.mode, active && styles.modeActive, active && styles.modeWide, pressed && styles.pressed, busy && !active && styles.disabled]}>
                <Ionicons name={item.icon} size={theme.layout.icon} color={active ? theme.colors.accent : theme.colors.textSecondary} />
                {/* Only the chosen mode is named, so four modes and two controls fit one pill on a phone. */}
                {active && <Text numberOfLines={1} style={[styles.modeText, styles.modeTextActive]}>{item.label}</Text>}
            </Pressable>;
        })}
        {/* Read at each utterance, so it can be switched mid-conversation. */}
        {/* Listen never uses the phone speaker and Speaker always does, so the switch only appears in Face to face. */}
        {mode === 'face' && <IconButton label="Play translations through the phone speaker" checked={speakerOn}
            icon={speakerOn ? 'volume-high-outline' : 'volume-mute-outline'} onPress={() => setSpeakerOn(value => !value)} />}
        <IconButton label="Open settings" icon="settings-outline" onPress={() => void openSettings()} />
    </View>;

    const languages = <View style={styles.languagePair}>
        <Pressable accessibilityRole="button" accessibilityLabel={'Your language: ' + left.name} disabled={busy} onPress={() => setPicker('you')} style={[styles.language, busy && styles.disabled]}>
            <Text style={styles.label}>You</Text><View style={styles.languageRow}><Text style={styles.languageName}>{left.name}</Text><Ionicons name="chevron-down" size={theme.layout.icon} color={theme.colors.textSecondary} /></View>
        </Pressable>
        <View style={styles.swap}><IconButton icon="swap-horizontal" label="Swap languages" onPress={swap} disabled={busy} /></View>
        <Pressable accessibilityRole="button" accessibilityLabel={'Their language: ' + right.name} disabled={busy} onPress={() => setPicker('them')} style={[styles.language, busy && styles.disabled]}>
            <Text style={styles.label}>Them</Text><View style={styles.languageRow}><Text style={styles.languageName}>{right.name}</Text><Ionicons name="chevron-down" size={theme.layout.icon} color={theme.colors.textSecondary} /></View>
        </Pressable>
    </View>;

    const [from, to] = typeAsYou ? [left, right] : [right, left];
    const input = useRef<TextInput>(null);
    // Flipping the chip to Chinese asks the keyboard for its Chinese layout; focusing applies it the first time.
    useEffect(() => { setKeyboardLanguage(input.current, from.keyboard); }, [from.keyboard]);
    // One field: the direction as a small chip, the text, then clear (only with nothing typed) or send.
    const typing = <View style={styles.composer}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Typing ${from.name} to ${to.name}. Tap to type ${to.name}`}
            onPress={() => setTypeAsYou(value => !value)} style={({ pressed }) => [styles.direction, pressed && styles.pressed]}>
            <Text style={styles.directionText}>{from.code} → {to.code}</Text>
        </Pressable>
        {/* Multiline so long messages wrap, but the keyboard's action key sends rather than adding a new line. */}
        <TextInput ref={input} onFocus={() => setKeyboardLanguage(input.current, from.keyboard)} multiline returnKeyType="send" submitBehavior="submit" onSubmitEditing={() => { if (canUse) submit(); }}
            accessibilityLabel="Message to translate" value={draft} onChangeText={changeDraft} maxLength={5000}
            placeholder={`Type in ${from.name}…`} placeholderTextColor={theme.colors.textSecondary} style={styles.input} />
        {idleWithHistory && !draft
            ? <IconButton label="Clear conversation" icon="trash-outline" onPress={translation.clear} />
            : <IconButton label="Translate message" icon="arrow-up-circle" onPress={submit} disabled={!canUse || !draft.trim()} />}
    </View>;

    return <View style={styles.root}><SafeAreaView style={styles.safe}>
        <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />
        {/* Edge-to-edge Android no longer resizes the window for the keyboard, so padding is needed on both platforms. */}
        <KeyboardAvoidingView style={styles.shell} behavior="padding">
            {!immersive && <View style={styles.header}>{modes}</View>}
            <View style={styles.workspace}>
                {!(mode === 'type' && keyboardOpen) && !immersive && <View style={styles.sidebar}>
                    {languages}
                    {loadingModel && <Busy label="Loading the translator…" />}
                </View>}
                <View style={styles.main}>
                    {mode !== 'type' ? <View style={styles.conversation}>
                        {unspoken ? <TypeOnlyNotice notice={unspoken} onType={() => setMode('type')} />
                            : <ConversationMode view={mode} speakerAllowed={speakerOn} selfLanguage={leftLang} otherLanguage={rightLang}
                                onActiveChange={setConversationActive} onSetup={() => void openSettings()} />}
                    </View> : <>
                        <View style={styles.conversation}>
                            <Conversation entries={translation.transcripts} currentText={translation.currentText} preview={translation.preview} busy={busy} configured={translation.isConfigured} checking={translation.checking}
                                emptyText="Type in either language." onSetup={() => void openSettings()} onReplay={translation.replay} onRetry={translation.retry} />
                        </View>
                        {!!translation.error && <ErrorNote message={translation.error} onDismiss={translation.dismissError} />}
                        <View style={styles.controls}>
                            {/* Type never opens the microphone; the only thing it does on its own is read a line aloud. */}
                            {translation.status === 'speaking' && <View style={styles.status} accessibilityLiveRegion="polite">
                                <Text style={styles.caption}>Reading the translation aloud</Text>
                            </View>}
                            {typing}
                        </View>
                    </>}
                </View>
            </View>
        </KeyboardAvoidingView>
    </SafeAreaView>
    <LanguagePicker side={picker} speech={mode !== 'type'} value={picker === 'you' ? leftLang : rightLang} onSelect={chooseLanguage} onClose={() => setPicker(null)} />
    <SettingsModal isVisible={settings} onClose={() => { translation.refreshConfiguration(); setSettings(false); }}
        leftLang={leftLang} rightLang={rightLang} autoSpeak={autoSpeak} onAutoSpeakChange={setAutoSpeak}
        onConfigurationChange={translation.refreshConfiguration}
        silenceWindowMs={silenceWindowMs} onSilenceWindowChange={changeSilenceWindow} />
    </View>;
}
