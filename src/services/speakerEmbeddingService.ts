import { NativeModules, Platform } from 'react-native';

/** Samples the extractor needs before a voiceprint means anything, at 16 kHz. */
export const MIN_EMBEDDING_SAMPLES = 16000;

/**
 * The bridge between captured speech and a comparable voiceprint.
 *
 * Kept deliberately thin: it holds no policy about thresholds, enrolment quality or what
 * a match means. Those live in speakerVerification, which is testable without a device.
 * This exists only so that layer has vectors to compare.
 */
export class SpeakerEmbeddingService {
    /** Voice matching is optional; without the module the app falls back to language. */
    static available(): boolean {
        return Platform.OS === 'android' && typeof NativeModules.SpeakerEmbedding?.compute === 'function';
    }

    static async isLoaded(): Promise<boolean> {
        if (!this.available()) return false;
        return Boolean(await NativeModules.SpeakerEmbedding.isLoaded());
    }

    /** Load the model and report its vector width, which profiles are validated against. */
    static async load(modelPath: string): Promise<number> {
        if (!this.available()) throw new Error('Voice matching needs the updated Android build.');
        return Number(await NativeModules.SpeakerEmbedding.load(modelPath));
    }

    /**
     * Measure one voice. Too-short audio rejects rather than returning a vector, because a
     * meaningless one compared against a profile gives a confident wrong answer.
     */
    static async measure(samples: number[]): Promise<number[]> {
        if (!this.available()) throw new Error('Voice matching needs the updated Android build.');
        if (samples.length < MIN_EMBEDDING_SAMPLES) {
            throw new Error('That was too short to recognise a voice. Speak for a moment longer.');
        }
        const embedding = await NativeModules.SpeakerEmbedding.compute(samples);
        if (!Array.isArray(embedding) || !embedding.length) {
            throw new Error('The voice could not be measured. Try again.');
        }
        return embedding.map(Number);
    }

    static async unload(): Promise<void> {
        if (this.available()) await NativeModules.SpeakerEmbedding.unload();
    }
}
