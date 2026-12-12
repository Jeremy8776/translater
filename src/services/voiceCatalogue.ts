/**
 * What the phone can speak with, for Settings and take turns: one listing and one preview, shared by every picker.
 *
 * The listing comes from the native bridge, which knows which voices are installed and which need Google's
 * servers. Expo's list knows neither, so it is only the fallback on a build or platform without the bridge.
 */
import { getLanguage, languageCode } from '../config/languages';
import { listSpeakers, preferenceForSpeaker, Speaker } from '../config/voiceChoice';
import { isCloudVoice, isNeuralVoice } from '../config/voiceNames';
import { OfflineSpeechService } from './offlineSpeechService';
import { TTSService } from './ttsService';

/** What a voice says when previewed: short, and in its own language. */
const SAMPLE: Record<string, string> = {
    zh: '你好，我是这个声音，来来来，都坐下吧。',
    en: 'Hello, this is my voice. Come on, everyone, sit down.',
};

/** Installed voice IDs for a language; cloud voices only when asked for. */
export async function installedVoices(language: string, cloud: boolean): Promise<string[]> {
    const native = await OfflineSpeechService.voices(language).catch(() => null);
    if (native) return native.filter(voice => cloud || !voice.network).map(voice => voice.id);
    const listed = (await TTSService.getVoices(language)).map(voice => voice.identifier);
    return listed.filter(id => cloud || !isCloudVoice(id));
}

/** The speakers to offer for a language, one row per person. */
export async function speakersFor(language: string, cloud: boolean): Promise<Speaker[]> {
    return listSpeakers(await installedVoices(language, cloud), cloud);
}

/** Say the sample as this speaker, through the same path a conversation uses so the preview is what will be heard. */
export async function previewSpeaker(language: string, speaker: string, cloud: boolean): Promise<void> {
    const base = (getLanguage(language)?.locale || language).split(/[-_]/)[0].toLowerCase();
    const text = SAMPLE[base] ?? SAMPLE.en;
    const voices = preferenceForSpeaker(speaker, cloud);
    if (OfflineSpeechService.available()) { await OfflineSpeechService.speak(text, language, 'earbuds', 1, voices, cloud); return; }
    await TTSService.speak(text, await firstInstalled(language, voices), language);
}

/** Native take-turns utterances in flight, so stopping take turns never cuts a conversation's speech. */
let turnsSpeaking = 0;

/**
 * Speak one take-turns translation as the stored speaker ('' for automatic), on the same native path a
 * conversation uses, so the cloud switch and the app's neural voices apply here too. Sound goes to headphones
 * when connected and the phone speaker otherwise.
 *
 * Without the native bridge (another platform, an older build), or when it cannot speak (no offline voice
 * installed), the system engine speaks instead with the phone's copy of the speaker: it cannot check the
 * network or reach the neural voices.
 */
export async function speakTurn(text: string, language: string, speaker: string, cloud: boolean): Promise<void> {
    if (!text.trim()) return;
    if (OfflineSpeechService.available()) {
        turnsSpeaking++;
        try { await OfflineSpeechService.speak(text, language, 'earbuds', 1, preferenceForSpeaker(speaker, cloud), cloud); return; }
        catch { /* fall through to the system engine, which may still have a voice */ }
        finally { turnsSpeaking--; }
    }
    const phone = preferenceForSpeaker(speaker, false).filter(id => !isNeuralVoice(id));
    await TTSService.speak(text, await firstInstalled(language, phone), language);
}

/**
 * Why a translation into this language will not be read aloud, or '' when it will be or cannot be told.
 * Spanish, French, Japanese and Korean had no offline voice on the S24 (12 December 2026) and Type showed the
 * translation in silence, with nothing to say why. The cloud switch may still speak it, so it is not judged.
 */
export async function unspokenNotice(language: string, cloud: boolean): Promise<string> {
    if (cloud || !OfflineSpeechService.available()) return '';
    try {
        if (await OfflineSpeechService.check(language)) return '';
        const prefix = `${languageCode(language).toLowerCase()}-neural-`;
        if ((await OfflineSpeechService.neuralVoices()).some(id => id.startsWith(prefix))) return '';
    } catch { return ''; }
    const name = getLanguage(language)?.name ?? language;
    return `No ${name} voice is installed on this phone, so ${name} is shown but not read aloud. Add one in Settings, under Phone voices.`;
}

/** Stop take-turns speech on whichever engine is speaking it. */
export async function stopTurnSpeech(): Promise<void> {
    await Promise.allSettled([TTSService.stop(), ...(turnsSpeaking > 0 ? [OfflineSpeechService.stop()] : [])]);
}

async function firstInstalled(language: string, voices: string[]): Promise<string> {
    if (!voices.length) return '';
    const installed = new Set(await installedVoices(language, voices.some(isCloudVoice)).catch(() => [] as string[]));
    return voices.find(id => installed.has(id)) ?? '';
}
