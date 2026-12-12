import { NativeModules, NativeEventEmitter, Platform } from 'react-native';
import { getLanguage } from '../config/languages';
import { ensureMicrophonePermission } from './permissionService';

export interface TranscriptionResult { text: string; isFinal: boolean; confidence: number; }
export interface ListenOptions {
    /** How long continuous silence may last before the turn ends. */
    silenceWindowMs?: number;
    /** A pause that outlasted the window. This is a completion, not a failure. */
    onSilenceTimeout?: (silentForMs: number) => void;
}

/** Long enough for a speaker to gather their thoughts without the turn being cut short. */
export const DEFAULT_SILENCE_WINDOW_MS = 60000;
export const MIN_SILENCE_WINDOW_MS = 5000;
export const MAX_SILENCE_WINDOW_MS = 300000;

/** Keep a user-entered window inside what the native module will accept. */
export function clampSilenceWindow(value: number): number {
    if (!Number.isFinite(value)) return DEFAULT_SILENCE_WINDOW_MS;
    return Math.max(MIN_SILENCE_WINDOW_MS, Math.min(MAX_SILENCE_WINDOW_MS, Math.round(value)));
}

/** Wrap project-owned Android recognition without loading Whisper on the web. */
export class STTService {
    private static subscriptions: { remove: () => void }[] = [];
    private static generation = 0;

    /** Capability is visible before a user attempts to start recording. */
    static isAvailable(): boolean {
        return Platform.OS === 'android' && typeof NativeModules.TranslatorSpeech?.startSystemTranscription === 'function';
    }

    /** Permission is requested only in response to an explicit recording action. */
    static async warmup(): Promise<void> {
        if (!this.isAvailable()) throw new Error('Voice input needs the Android development build. You can still type a message.');
        if (!await ensureMicrophonePermission()) throw new Error('Microphone access is off. Enable it in your device settings, then try again.');
    }

    /** Use the selected speaker locale; do not claim automatic bilingual recognition. */
    static async startListening(
        onResult?: (result: TranscriptionResult) => void,
        onAudioLevel?: (level: number) => void,
        onError?: (error: unknown) => void,
        languages?: string | string[],
        options: ListenOptions = {},
    ): Promise<void> {
        await this.stopListening();
        const generation = this.generation;
        await this.warmup();
        if (generation !== this.generation) return;
        const bridge = NativeModules.TranslatorSpeech;
        const emitter = new NativeEventEmitter(bridge);
        const language = Array.isArray(languages) ? languages[0] : languages || 'ENGLISH';
        const window = clampSilenceWindow(options.silenceWindowMs ?? DEFAULT_SILENCE_WINDOW_MS);
        const onSilenceTimeout = options.onSilenceTimeout;
        this.subscriptions = [
            emitter.addListener('onSpeechResult', data => {
                if (generation === this.generation && typeof data?.text === 'string') {
                    onResult?.({ text: data.text, isFinal: Boolean(data.isFinal), confidence: 1 });
                }
            }),
            emitter.addListener('onSpeechLevel', data => {
                if (generation === this.generation && Number.isFinite(data?.level)) onAudioLevel?.(Math.max(0, Math.min(1, data.level)));
            }),
            emitter.addListener('onSpeechError', data => {
                // Silence is reported separately; anything arriving here is a real fault.
                const message = data?.code === 6 || data?.code === 7
                    ? 'No speech was recognised. Tap a language and try again.'
                    : 'Speech recognition stopped. Check your connection and microphone, then try again.';
                if (generation === this.generation) onError?.(new Error(message));
            }),
            emitter.addListener('onSpeechSilenceTimeout', data => {
                if (generation !== this.generation) return;
                if (data?.exhausted === false) {
                    onError?.(new Error('Speech recognition kept restarting. Check your microphone, then try again.'));
                    return;
                }
                onSilenceTimeout?.(Number(data?.silentForMs) || 0);
            }),
        ];
        try { await bridge.startSystemTranscription(getLanguage(language)?.locale || language, window); }
        catch {
            if (generation === this.generation) await this.stopListening();
            throw new Error('Could not start the microphone. Please try again.');
        }
    }

    /** Invalidate callbacks before stopping native work. */
    static async stopListening(): Promise<void> {
        this.generation++;
        this.subscriptions.forEach(subscription => subscription.remove());
        this.subscriptions = [];
        await NativeModules.TranslatorSpeech?.stopSystemTranscription?.();
    }

    /** Retained for the separate prototype interface. */
    static async transcribeFile(): Promise<string> { throw new Error('File transcription is not available.'); }
}

