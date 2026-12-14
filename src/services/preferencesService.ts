import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { clampSilenceWindow, DEFAULT_SILENCE_WINDOW_MS } from './sttService';
import { Gender, voiceKey } from '../config/voiceChoice';
import { speakerOf } from '../config/voiceNames';
import { DEFAULT_MICROPHONE_PROCESSING, isMicrophoneProcessing, MicrophoneProcessing } from '../config/microphone';

const SILENCE_WINDOW_KEY = 'silence_window_ms';
const MICROPHONE_KEY = 'microphone_processing';
const RECORD_KEY = 'record_sessions';
const VOICES_KEY = 'chosen_voices';
const CLOUD_VOICES_KEY = 'cloud_voices';
const SPEAKER_INPUT_KEY = 'speaker_input';

/**
 * Small, non-secret session preferences.
 *
 * These use the same secure store as the provider key rather than adding a second storage
 * dependency for one number. Nothing here is sensitive; a read failure falls back to the
 * default instead of blocking a session, because losing a preference must never stop the
 * user from talking.
 */
export class PreferencesService {
    /** How long a speaker may pause before the turn is treated as finished. */
    static async getSilenceWindowMs(): Promise<number> {
        if (Platform.OS === 'web') return DEFAULT_SILENCE_WINDOW_MS;
        try {
            const stored = await SecureStore.getItemAsync(SILENCE_WINDOW_KEY);
            return stored === null ? DEFAULT_SILENCE_WINDOW_MS : clampSilenceWindow(Number(stored));
        } catch {
            return DEFAULT_SILENCE_WINDOW_MS;
        }
    }

    /** Microphone processing for local recognition; an unreadable or unknown value uses the default. */
    static async getMicrophoneProcessing(): Promise<MicrophoneProcessing> {
        if (Platform.OS === 'web') return DEFAULT_MICROPHONE_PROCESSING;
        try {
            const stored = await SecureStore.getItemAsync(MICROPHONE_KEY);
            return isMicrophoneProcessing(stored) ? stored : DEFAULT_MICROPHONE_PROCESSING;
        } catch {
            return DEFAULT_MICROPHONE_PROCESSING;
        }
    }

    static async setMicrophoneProcessing(value: MicrophoneProcessing): Promise<void> {
        if (Platform.OS === 'web' || !isMicrophoneProcessing(value)) return;
        try { await SecureStore.setItemAsync(MICROPHONE_KEY, value); }
        catch { /* A preference that fails to save must not interrupt the session. */ }
    }

    /** Whether sessions save their audio on the phone for replay testing. Off unless explicitly enabled. */
    static async getRecordSessions(): Promise<boolean> {
        if (Platform.OS === 'web') return false;
        try { return (await SecureStore.getItemAsync(RECORD_KEY)) === 'true'; }
        catch { return false; }
    }

    /**
     * The speaker chosen per language and gender, or nothing to let the app choose. Kept as one small JSON
     * object so a new pair costs no new key: { "en:female": "en-us-x-iog" }. Values are speakers, not engine
     * IDs (src/config/voiceChoice.ts); older builds stored IDs, and readers pass them through speakerOf.
     */
    static async getChosenVoices(): Promise<Record<string, string>> {
        if (Platform.OS === 'web') return {};
        try {
            const stored = await SecureStore.getItemAsync(VOICES_KEY);
            const parsed = stored ? JSON.parse(stored) : {};
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, string> : {};
        } catch { return {}; }
    }

    static async setChosenVoice(language: string, gender: Gender, voice: string): Promise<void> {
        await this.setVoiceSetting(voiceKey(language, gender), voice);
    }

    /**
     * Whether Google's cloud may make the voices while the phone is online. Off unless switched on: with it on,
     * translated text leaves the phone to be spoken, which a person must choose rather than discover.
     */
    static async getCloudVoices(): Promise<boolean> {
        if (Platform.OS === 'web') return false;
        try { return (await SecureStore.getItemAsync(CLOUD_VOICES_KEY)) === 'true'; }
        catch { return false; }
    }

    static async setCloudVoices(value: boolean): Promise<void> {
        if (Platform.OS === 'web') return;
        try { await SecureStore.setItemAsync(CLOUD_VOICES_KEY, value === true ? 'true' : 'false'); }
        catch { /* A preference that fails to save must not interrupt the session. */ }
    }

    /** One speaker remembered under a key ("en:female", "turns:self"); an empty voice returns it to automatic. */
    static async setVoiceSetting(key: string, voice: string): Promise<void> {
        if (Platform.OS === 'web' || !key) return;
        try {
            const chosen = await this.getChosenVoices();
            if (voice) chosen[key] = speakerOf(voice); else delete chosen[key];
            await SecureStore.setItemAsync(VOICES_KEY, JSON.stringify(chosen));
        } catch { /* a failed save leaves the previous choice in place */ }
    }

    /** Speaker mode's microphone: 'hold' (hold to talk, the default) or 'open' (open mic). */
    static async getSpeakerInput(): Promise<'hold' | 'open'> {
        if (Platform.OS === 'web') return 'hold';
        try { return (await SecureStore.getItemAsync(SPEAKER_INPUT_KEY)) === 'open' ? 'open' : 'hold'; }
        catch { return 'hold'; }
    }

    static async setSpeakerInput(value: 'hold' | 'open'): Promise<void> {
        if (Platform.OS === 'web') return;
        try { await SecureStore.setItemAsync(SPEAKER_INPUT_KEY, value === 'open' ? 'open' : 'hold'); }
        catch { /* A preference that fails to save must not interrupt the session. */ }
    }

    static async setRecordSessions(value: boolean): Promise<void> {
        if (Platform.OS === 'web') return;
        try { await SecureStore.setItemAsync(RECORD_KEY, value === true ? 'true' : 'false'); }
        catch { /* A preference that fails to save must not interrupt the session. */ }
    }

    /** Persist a clamped value and report what was actually stored. */
    static async setSilenceWindowMs(value: number): Promise<number> {
        const clamped = clampSilenceWindow(value);
        if (Platform.OS === 'web') return clamped;
        try { await SecureStore.setItemAsync(SILENCE_WINDOW_KEY, String(clamped)); }
        catch { /* A preference that fails to save must not interrupt the session. */ }
        return clamped;
    }
}
