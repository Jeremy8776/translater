import * as Speech from 'expo-speech';
import { getLanguage } from '../config/languages';

/** Use installed device voices instead of undocumented third-party speech endpoints. */
export class TTSService {
    private static currentLanguage = 'en-US';
    private static generation = 0;
    private static pending = new Set<() => void>();
    private static binding: Promise<void> | null = null;

    /**
     * Android binds its speech engine lazily, so the first request after launch can fail
     * with "not bound to TTS engine" and produce silence with no error. Querying voices
     * forces the binding, and the promise is cached so later turns pay nothing.
     */
    private static async ensureEngine(): Promise<void> {
        if (!this.binding) {
            this.binding = Speech.getAvailableVoicesAsync().then(() => undefined).catch(() => {
                // A failed warm-up must not block playback; the speak call reports its own error.
                this.binding = null;
            });
        }
        await this.binding;
    }

    /** Device voice discovery does not send translation content. */
    static async preloadVoice(): Promise<void> { await Speech.getAvailableVoicesAsync(); }

    /** Keep legacy call sites compatible; actual voice identifiers are selected in settings. */
    static setVoiceGender(male: boolean): void { void male; /* Device voice metadata does not expose gender. */ }

    /** Resolve provider language codes through the shared catalogue. */
    static setLanguage(language: string): void { this.currentLanguage = getLanguage(language)?.locale || language; }

    /** Present the real voices available for a language on this device. */
    static async getVoices(language: string): Promise<Speech.Voice[]> {
        const locale = getLanguage(language)?.locale || language;
        const base = locale.split('-')[0].toLowerCase();
        const voices = await Speech.getAvailableVoicesAsync();
        return voices.filter(voice => voice.language.split(/[-_]/)[0].toLowerCase() === base);
    }

    /** Resolve only when playback ends; stop also settles every waiting caller. */
    static async speak(text: string, voiceId?: string, language?: string, _pan = 0): Promise<void> {
        void _pan; // Device speech follows the system output; stereo panning is unsupported.
        if (!text.trim()) return;
        const generation = this.generation;
        await this.ensureEngine();
        if (generation !== this.generation) return;
        const locale = getLanguage(language || this.currentLanguage)?.locale || language || this.currentLanguage;
        const limit = Speech.maxSpeechInputLength || 3000;
        if (text.length > limit) throw new Error('This translation is too long to read aloud. Read it in the conversation.');
        return new Promise<void>((resolve, reject) => {
            const done = () => { this.pending.delete(done); resolve(); };
            this.pending.add(done);
            if (generation !== this.generation) { done(); return; }
            try {
                Speech.speak(text, {
                    language: locale,
                    ...(voiceId && !voiceId.startsWith('voice_') ? { voice: voiceId } : {}),
                    onDone: done, onStopped: done,
                    onError: () => {
                        this.pending.delete(done);
                        reject(new Error('Audio could not play. Check your device voice settings; your translation is still here.'));
                    },
                });
            } catch {
                this.pending.delete(done);
                reject(new Error('Audio could not play. Your translation is still here.'));
            }
        });
    }

    /** Invalidate and settle outstanding playback before another session begins. */
    static async stop(): Promise<void> {
        this.generation++;
        this.pending.forEach(resolve => resolve());
        this.pending.clear();
        await Speech.stop();
    }
}

