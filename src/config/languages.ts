/**
 * One catalogue keeps recognition, translation and playback in agreement.
 * `keyboard` is the layout asked of the keyboard when typing that language. Samsung Keyboard only switches to a
 * layout the user has enabled, and English (US) is disabled on the developer's S24, so English asks for English (UK).
 * `speech` is the language's code in the on-device recogniser (SenseVoice), or null when no installed model
 * hears it. Spanish, French and German came out as invented English and Chinese in Listen on the S24
 * (12 December 2026), so they translate in Type only.
 */
export const LANGUAGES = [
    { id: 'ENGLISH', name: 'English', nativeName: 'English', code: 'EN', locale: 'en-US', keyboard: 'en-GB', speech: 'en' },
    { id: 'CHINESE', name: 'Chinese', nativeName: '中文', code: 'ZH', locale: 'zh-CN', keyboard: 'zh-CN', speech: 'zh' },
    { id: 'JAPANESE', name: 'Japanese', nativeName: '日本語', code: 'JA', locale: 'ja-JP', keyboard: 'ja-JP', speech: 'ja' },
    { id: 'KOREAN', name: 'Korean', nativeName: '한국어', code: 'KO', locale: 'ko-KR', keyboard: 'ko-KR', speech: 'ko' },
    { id: 'SPANISH', name: 'Spanish', nativeName: 'Español', code: 'ES', locale: 'es-ES', keyboard: 'es-ES', speech: null },
    { id: 'FRENCH', name: 'French', nativeName: 'Français', code: 'FR', locale: 'fr-FR', keyboard: 'fr-FR', speech: null },
    { id: 'GERMAN', name: 'German', nativeName: 'Deutsch', code: 'DE', locale: 'de-DE', keyboard: 'de-DE', speech: null },
] as const;

/** Resolve provider codes and names without unreliable two-letter slicing. */
export function languageCode(value: string): string {
    const normalized = value.trim().toUpperCase();
    return LANGUAGES.find(language => language.id === normalized)?.code ?? normalized.split(/[-_]/)[0];
}

/** Unknown provider codes remain visible instead of being mislabeled English. */
export function getLanguage(value: string) {
    return LANGUAGES.find(language => language.code === languageCode(value));
}


/** The recogniser's code for a language, or '' when speech in it cannot be recognised on the phone. */
export function speechCode(value: string): string {
    return getLanguage(value)?.speech ?? '';
}

/** The chosen languages that work in Type only, in the order given; empty when the pair can be spoken. */
export function typeOnly(values: string[]): string[] {
    return values.filter(value => !speechCode(value));
}

/** Names of the languages the conversation modes can hear, for the notice shown in place of Start. */
export function spokenLanguageNames(): string[] {
    return LANGUAGES.filter(language => language.speech).map(language => language.name);
}

function list(names: string[]): string {
    return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * What Listen and Face to face say in place of Start when a chosen language cannot be heard, or null when
 * the pair can be spoken. Saying so beats starting: the recogniser turns unknown speech into confident nonsense.
 */
export function typeOnlyNotice(values: string[]): { title: string; body: string } | null {
    const names = typeOnly(values).map(value => getLanguage(value)?.name ?? value);
    if (!names.length) return null;
    return {
        title: `${list(names)} ${names.length > 1 ? 'work' : 'works'} in Type only`,
        body: `This phone can hear ${list(spokenLanguageNames())}. Type ${names.length > 1 ? 'these languages' : list(names)} instead and the translation is the same.`,
    };
}
