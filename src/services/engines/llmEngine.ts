import { NativeModules, Platform } from 'react-native';
import { languageCode } from '../../config/languages';
import type { TranslationEngine, TranslationOutcome, TranslationRequest } from '../translationEngine';

/**
 * Offline Chinese/English translation with Hy-MT2-1.8B through llama.cpp (native LlmTranslator).
 *
 * On desktop replays of the S24 trials it kept meaning ML Kit lost ("红烧肉" as braised pork, "How many
 * did you make?" as 你做了多少个) and recovered some misrecognised lines (docs/FLUID_INTERPRETATION.md).
 * It wraps the ML Kit engine: a phrase the model cannot translate, or any other language pair, goes to
 * the fallback, so switching engines never loses a translation. Readiness never downloads or loads.
 */
const PAIRS = new Set(['EN:ZH', 'ZH:EN']);

export function supportsLlm(): boolean {
    return Platform.OS === 'android' && typeof NativeModules.LlmTranslator?.translate === 'function';
}

/**
 * Load the model before the first translation. Loading took 1.95 s on the S24, so the first typed message took
 * about 3 s while later ones took under 1 s. Only for English and Chinese, the pairs the model translates.
 */
export async function warmLlm(from: string, to: string): Promise<void> {
    if (!supportsLlm() || typeof NativeModules.LlmTranslator.load !== 'function') return;
    if (!PAIRS.has(`${languageCode(from)}:${languageCode(to)}`)) return;
    try { await NativeModules.LlmTranslator.load(); } catch { /* the first translation loads it instead */ }
}

/** Whether the model file is installed on this phone. */
export async function isLlmInstalled(): Promise<boolean> {
    if (!supportsLlm()) return false;
    try { return Boolean(await NativeModules.LlmTranslator.ready()); } catch { return false; }
}

export function createLlmEngine(pair: () => { from: string; to: string }, fallback?: TranslationEngine): TranslationEngine {
    let installed = false;
    const supported = (from: string, to: string) => PAIRS.has(`${languageCode(from)}:${languageCode(to)}`);
    return {
        id: 'hy-mt2', offline: true,
        async prepare() { installed = await isLlmInstalled(); },
        isReady: () => (installed && supported(pair().from, pair().to)) || Boolean(fallback?.isReady()),
        async translate(request: TranslationRequest): Promise<TranslationOutcome> {
            const from = languageCode(request.from);
            const to = languageCode(request.to);
            if (installed && supported(from, to)) {
                try {
                    // Context and a Henan glossary are added natively (TranslationPrompt.java).
                    const text = await NativeModules.LlmTranslator.translate(request.text, from, to, (request.context ?? []).join('\n'));
                    if (request.signal?.aborted) throw new Error('Translation cancelled.');
                    if (typeof text === 'string' && text.trim()) return { text: text.trim(), from, to, engine: 'hy-mt2' };
                } catch (error) {
                    if (request.signal?.aborted) throw error;
                }
            }
            if (!fallback) throw new Error('The offline translator could not translate this phrase.');
            return fallback.translate(request);
        },
    };
}
