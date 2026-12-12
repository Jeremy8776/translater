import { NativeEventEmitter, NativeModules, Platform } from 'react-native';

export interface InstallProgress { done: number; total: number; }

/** Native codes become guidance; native messages never reach the screen unmapped. */
const MESSAGES: Record<string, string> = {
    NETWORK: 'The download stopped. Connect to the internet and try again; it continues from where it stopped.',
    STORAGE: 'Not enough free space. The speech files need about 200 MB. Free some space and try again.',
    CORRUPT: 'A downloaded file failed its integrity check and was removed. Try again.',
    BUSY: 'The speech files are still downloading. Wait a moment and try again.',
};
const FALLBACK = 'The speech files could not be installed. Try again.';
const installed = new Set<() => void>();

/**
 * Downloads the pinned recognition files once, before travel. This is the only network step for
 * recognition: readiness checks and conversation start never call it.
 */
export class RecognitionInstallService {
    static available(): boolean {
        return Platform.OS === 'android' && typeof NativeModules.RecognitionInstaller?.install === 'function';
    }

    /**
     * Resolves false when cancelled. The progress listener is removed however the attempt ends.
     * Speaker identity is a separate small pack, so its absence never blocks transcription.
     */
    static async install(onProgress: (value: InstallProgress) => void, pack: 'base' | 'sentence' | 'speaker' | 'translation' | 'listen' | 'voice' = 'base'): Promise<boolean> {
        if (!this.available()) throw new Error('Install the updated Android build to download the speech files.');
        const bridge = NativeModules.RecognitionInstaller;
        const subscription = new NativeEventEmitter(bridge).addListener('recognitionInstallProgress', (value: InstallProgress) => onProgress(value));
        let result: boolean;
        try {
            result = Boolean(await bridge.install(pack));
        } catch (error) {
            const code = (error as { code?: unknown } | null)?.code;
            throw new Error((typeof code === 'string' && MESSAGES[code]) || FALLBACK);
        } finally { subscription.remove(); }
        if (result) installed.forEach(listener => listener());
        return result;
    }

    /** The partial download is kept, so the next install resumes. */
    static async cancel(): Promise<void> {
        if (this.available()) await NativeModules.RecognitionInstaller.cancel();
    }

    /** Lets an already mounted conversation notice files installed from Settings. */
    static onInstalled(listener: () => void): () => void {
        installed.add(listener);
        return () => { installed.delete(listener); };
    }
}
