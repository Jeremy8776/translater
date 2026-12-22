import { NativeModules, Platform } from 'react-native';
import { getLanguage } from '../config/languages';
import type { PlaybackHold } from './replyControl';

/** Hands-free playback uses a dedicated bridge because Expo omits voice network metadata. */
export class OfflineSpeechService {
    private static generation = 0;
    private static pending = new Set<() => void>();

    static available(): boolean {
        return Platform.OS === 'android' && typeof NativeModules.OfflineSpeech?.check === 'function'
            && typeof NativeModules.OfflineSpeech?.speak === 'function';
    }

    /** A null result means no installed local voice; exceptions mean the check failed. */
    static async check(language: string): Promise<string | null> {
        if (!this.available()) throw new Error('Offline playback needs the updated Android build.');
        const result = await NativeModules.OfflineSpeech.check(getLanguage(language)?.locale || language);
        return typeof result === 'string' && result.trim() ? result : null;
    }

    /**
     * The installed voices for a language, each marked with whether it needs Google's servers. Null on a build
     * without the listing, so the caller can fall back to what Expo reports.
     */
    static async voices(language: string): Promise<{ id: string; network: boolean }[] | null> {
        if (!this.available() || typeof NativeModules.OfflineSpeech.voices !== 'function') return null;
        const listed: unknown = await NativeModules.OfflineSpeech.voices(getLanguage(language)?.locale || language);
        if (!Array.isArray(listed)) return null;
        return listed.filter(item => typeof item?.id === 'string').map(item => ({ id: item.id as string, network: item.network === true }));
    }

    /**
     * Load the models behind any chosen neural voices before the first line, so a conversation does not open
     * with a one to three second wait. Does nothing for the phone's own voices, and never downloads.
     */
    static async warm(voices: string[]): Promise<void> {
        if (!this.available() || typeof NativeModules.OfflineSpeech.warm !== 'function' || !voices.length) return;
        await NativeModules.OfflineSpeech.warm(voices).catch(() => undefined);
    }

    /** The installed neural voice IDs; empty until the neural voice pack has been downloaded in Settings. */
    static async neuralVoices(): Promise<string[]> {
        if (!this.available() || typeof NativeModules.OfflineSpeech.neuralVoices !== 'function') return [];
        const listed: unknown = await NativeModules.OfflineSpeech.neuralVoices();
        return Array.isArray(listed) ? listed.filter((id): id is string => typeof id === 'string') : [];
    }

    /** Check every target before opening the microphone; cloud translation consent excludes TTS. */
    static async prepare(languages: string[]): Promise<void> {
        const missing: string[] = [];
        for (const language of new Set(languages)) {
            if (!await this.check(language)) missing.push(getLanguage(language)?.name || language);
        }
        if (missing.length) throw new Error(`Install offline voices for ${missing.join(' and ')} in Android speech settings before starting hands-free conversation.`);
    }

    /**
     * The native bridge revalidates locality per utterance and resolves at playback completion.
     * With a destination, the wearer's translations go to headphones when connected (else the
     * speaker) and the other party's go to the phone speaker; older builds follow the system route.
     */
    /**
     * voices is who should speak, best first (src/config/voiceChoice.ts); the phone uses the first one installed.
     * cloud is the Settings switch: only with it on may a voice be made on Google's servers, and only while online.
     */
    static async speak(text: string, language: string, destination?: 'earbuds' | 'speaker' | 'earbuds-private' | 'reply', rate = 1, voices: string[] = [], cloud = false): Promise<string | null> {
        if (!text.trim()) return null;
        if (!this.available()) throw new Error('Offline playback needs the updated Android build.');
        const generation = this.generation;
        return new Promise<string | null>((resolve, reject) => {
            // Resolves with the output Android actually used when the build reports it, so routing is verifiable.
            const done = (route?: unknown) => { this.pending.delete(done); resolve(typeof route === 'string' ? route : null); };
            this.pending.add(done);
            Promise.resolve().then(() => {
                if (generation !== this.generation) return;
                const locale = getLanguage(language)?.locale || language;
                return destination && typeof NativeModules.OfflineSpeech.speakTo === 'function'
                    ? NativeModules.OfflineSpeech.speakTo(text, locale, destination, rate, voices, cloud)
                    : NativeModules.OfflineSpeech.speak(text, locale);
            }).then(done, () => {
                this.pending.delete(done);
                if (generation !== this.generation) resolve(null);
                else reject(new Error('Offline audio could not play. Check installed voices in Settings; the translated text is still available.'));
            });
        });
    }

    /** Pause all the phone is saying, or only what is in the headphones, or carry on from the same place; does nothing on older builds. */
    static async holdPlayback(held: PlaybackHold): Promise<void> {
        if (this.available() && typeof NativeModules.OfflineSpeech.holdPlayback === 'function') await NativeModules.OfflineSpeech.holdPlayback(held);
    }

    /** Settle JS callers even if the platform never sends its stopped callback. */
    static async stop(): Promise<void> {
        this.generation++;
        this.pending.forEach(done => done());
        this.pending.clear();
        if (this.available()) await NativeModules.OfflineSpeech.stop();
    }

    static async openSettings(): Promise<void> {
        if (!this.available()) throw new Error('Offline playback needs the updated Android build.');
        await NativeModules.OfflineSpeech.openSettings();
    }
}
