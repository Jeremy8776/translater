import { NativeModules, Platform } from 'react-native';
import { languageCode } from '../../config/languages';
import type { TranslationEngine, TranslationRequest, TranslationOutcome } from '../translationEngine';

/** Pairs ML Kit covers that the app's catalogue also offers. */
export function supportsOnDevice(): boolean {
    return Platform.OS === 'android' && typeof NativeModules.MlKitTranslator?.translate === 'function';
}

/** Check language-pack readiness before the first phrase, without speculative cloud use. */
export function createOnDeviceEngine(pair: () => { from: string; to: string }): TranslationEngine {
    let readyPair = '';
    let checking: Promise<void> | null = null;
    const key = () => {
        const { from, to } = pair();
        return [languageCode(from), languageCode(to)].sort().join(':');
    };
    const prepare = (): Promise<void> => {
        if (checking) return checking;
        if (!supportsOnDevice()) return Promise.resolve();
        const requestedPair = key();
        const { from, to } = pair();
        readyPair = '';
        checking = Promise.resolve().then(() => NativeModules.MlKitTranslator.isReady(languageCode(from), languageCode(to)))
            .then(value => { if (value && key() === requestedPair) readyPair = requestedPair; })
            .catch(() => { readyPair = ''; })
            .finally(() => { checking = null; });
        return checking;
    };
    return {
        id: 'on-device', offline: true, prepare,
        isReady: () => supportsOnDevice() && readyPair === key(),
        async translate(request: TranslationRequest): Promise<TranslationOutcome> {
            if (!supportsOnDevice()) throw new Error('On-device translation needs the updated Android build.');
            if (request.signal?.aborted) throw new Error('Translation cancelled.');
            const from = languageCode(request.from);
            const to = languageCode(request.to);
            const text = await NativeModules.MlKitTranslator.translate(request.text, from, to);
            if (request.signal?.aborted) throw new Error('Translation cancelled.');
            if (typeof text !== 'string' || !text.trim()) throw new Error('The offline translator returned nothing.');
            return { text, from, to, engine: 'on-device' };
        },
    };
}

/** Ask native whether a pair is downloaded; checking never downloads anything. */
export async function isOnDeviceReady(from: string, to: string): Promise<boolean> {
    if (!supportsOnDevice()) return false;
    return Boolean(await NativeModules.MlKitTranslator.isReady(languageCode(from), languageCode(to)));
}

/** User-initiated provisioning is separate from session readiness. */
export async function downloadOnDevicePacks(from: string, to: string): Promise<void> {
    if (!supportsOnDevice()) throw new Error('On-device translation needs the updated Android build.');
    await NativeModules.MlKitTranslator.download(languageCode(from), languageCode(to));
}
