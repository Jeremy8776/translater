import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { Voiceprint } from './speakerVerification';

const PROFILE_KEY = 'voiceprint_v1';
/** Guards against a stored profile from an incompatible embedding model. */
const EXPECTED_WIDTH_MIN = 32;

/**
 * Stores the wearer's voiceprint.
 *
 * A voiceprint is biometric-adjacent, so it lives in the operating system credential store
 * beside the provider key rather than in plain application storage, and it never leaves the
 * device. It is a derived vector, not recorded audio; no conversation is retained.
 *
 * The key is versioned because a different embedding model produces vectors that cannot be
 * compared with the old ones. Changing models must invalidate profiles, not silently
 * compare incompatible numbers.
 */
export class SpeakerProfileService {
    /** A malformed or foreign-model profile reads as absent, so a session re-enrols. */
    static async load(): Promise<Voiceprint | null> {
        if (Platform.OS === 'web') return null;
        try {
            const stored = await SecureStore.getItemAsync(PROFILE_KEY);
            if (!stored) return null;
            return this.parse(stored);
        } catch {
            return null;
        }
    }

    /** Validate before trusting anything read back from storage. */
    static parse(stored: string): Voiceprint | null {
        try {
            const value = JSON.parse(stored) as Partial<Voiceprint>;
            const vector = value?.vector;
            if (!Array.isArray(vector) || vector.length < EXPECTED_WIDTH_MIN) return null;
            if (!vector.every(entry => typeof entry === 'number' && Number.isFinite(entry))) return null;
            return {
                vector,
                samples: typeof value.samples === 'number' ? value.samples : 0,
                createdAt: typeof value.createdAt === 'number' ? value.createdAt : 0,
            };
        } catch {
            return null;
        }
    }

    /** Persist a profile. Failure is surfaced, because silent loss would misroute speech. */
    static async save(profile: Voiceprint): Promise<void> {
        if (Platform.OS === 'web') throw new Error('Enrol your voice in the Android app.');
        try { await SecureStore.setItemAsync(PROFILE_KEY, JSON.stringify(profile)); }
        catch { throw new Error('Could not save your voice profile. Please try again.'); }
    }

    /** Remove the profile. Sessions then treat every speaker as someone else. */
    static async clear(): Promise<void> {
        if (Platform.OS === 'web') return;
        try { await SecureStore.deleteItemAsync(PROFILE_KEY); }
        catch { throw new Error('Could not remove your voice profile. Please try again.'); }
    }
}
