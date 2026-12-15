/**
 * Human names for Android voice identifiers.
 *
 * Engines report IDs such as "en-US-SMTf00" (Samsung) or "cmn-cn-x-ccc-local" (Google). Google's offline
 * voices are named and gendered from measurement, not from the ID: every one of them claims "very high"
 * quality and reports no gender, so each was rendered once and its median pitch taken
 * (scripts/voice-pitch.py), against the 165 Hz boundary the phone uses. A voice this table has not met
 * keeps a gender-neutral name derived from its ID, so it is never a guess dressed as a fact.
 *
 * The app's own neural voices ("en-neural-lena", config/neural-voice.json) are in the same table, measured the
 * same way from desktop renders of the same models, and are marked "neural voice" wherever they are listed.
 */
export interface VoiceLabel { name: string; detail: string; }
export type VoiceGender = 'female' | 'male' | 'unknown';

/**
 * Measured on the S24: median pitch in Hz, with names fixed to the voice. Every English and Chinese voice the
 * phone offers was rendered once by the developer probe and measured (scripts/voice-pitch.py); a voice's cloud
 * and offline versions are the same speaker and measured within a few Hz of each other, so one entry covers both.
 */
const MEASURED: Record<string, { name: string; gender: 'female' | 'male'; hz: number }> = {
    'en-gb-x-gba': { name: 'Amelia', gender: 'female', hz: 218 },
    'en-gb-x-gbc': { name: 'Charlotte', gender: 'female', hz: 198 },
    'en-gb-x-gbg': { name: 'Georgia', gender: 'female', hz: 231 },
    'en-us-x-iob': { name: 'Olivia', gender: 'female', hz: 189 },
    'en-us-x-iog': { name: 'Grace', gender: 'female', hz: 233 },
    'en-us-x-sfg': { name: 'Sophie', gender: 'female', hz: 220 },
    'en-us-x-tpf': { name: 'Faith', gender: 'female', hz: 212 },
    'en-au-x-aua': { name: 'Ava', gender: 'female', hz: 224 },
    'en-au-x-auc': { name: 'Zara', gender: 'female', hz: 210 },
    'en-in-x-ena': { name: 'Priya', gender: 'female', hz: 247 },
    'en-in-x-enc': { name: 'Anjali', gender: 'female', hz: 279 },
    'en-in-x-ene': { name: 'Divya', gender: 'female', hz: 178 },
    'en-ng-x-tfn': { name: 'Adaeze', gender: 'female', hz: 218 },
    'en-gb-x-gbb': { name: 'Ben', gender: 'male', hz: 142 },
    'en-gb-x-gbd': { name: 'Douglas', gender: 'male', hz: 109 },
    'en-gb-x-rjs': { name: 'Rupert', gender: 'male', hz: 125 },
    'en-us-x-iol': { name: 'Leo', gender: 'male', hz: 138 },
    'en-us-x-iom': { name: 'Mason', gender: 'male', hz: 140 },
    'en-us-x-msm00013': { name: 'Milo', gender: 'male', hz: 103 },
    'en-us-x-tpc': { name: 'Chris', gender: 'male', hz: 150 },
    'en-us-x-tpd': { name: 'Dylan', gender: 'male', hz: 134 },
    'en-au-x-aub': { name: 'Blake', gender: 'male', hz: 141 },
    'en-au-x-aud': { name: 'Cooper', gender: 'male', hz: 153 },
    'en-in-x-end': { name: 'Arjun', gender: 'male', hz: 143 },
    'cmn-cn-x-ccc': { name: '小晨', gender: 'female', hz: 209 },
    'cmn-cn-x-ssa': { name: '苏雅', gender: 'female', hz: 249 },
    'cmn-cn-x-ccd': { name: '大伟', gender: 'male', hz: 144 },
    'cmn-cn-x-cce': { name: '小杰', gender: 'male', hz: 143 },
    // Taiwanese voices and the two default Chinese voices are not installed on the S24, so they could not be
    // rendered or measured. The developer placed these by ear; hz 0 marks a judgement rather than a measurement.
    'cmn-tw-x-ctc': { name: '佳芸', gender: 'female', hz: 0 },
    'cmn-tw-x-ctd': { name: '家豪', gender: 'male', hz: 0 },
    'cmn-tw-x-cte': { name: '志明', gender: 'male', hz: 0 },
    'zh-CN-language': { name: '小云', gender: 'female', hz: 0 },
    'zh-TW-language': { name: '雅婷', gender: 'female', hz: 0 },
    // Neural voices, rendered on the desktop by scripts/tts-bench.py (docs/FLUID_INTERPRETATION.md, 8 December 2026).
    // Lena and 晓琳 are one bilingual model speaking each language. 超文 reads 170 to 181 Hz, just above the
    // 165 Hz boundary; it is listed as a man's voice on its name and on the 80 Hz it sits below the women's
    // voices from the same family, which is a judgement for the developer's ear to confirm, not a measurement.
    'en-neural-lena': { name: 'Lena', gender: 'female', hz: 235 },
    'zh-neural-xiaolin': { name: '晓琳', gender: 'female', hz: 262 },
    'zh-neural-chaowen': { name: '超文', gender: 'male', hz: 175 },
    // Jeremy's own voice (docs/VOICE_CLONING.md), measured from desktop renders of the exported model.
    'zh-neural-jeremy': { name: 'Jeremy', gender: 'male', hz: 120 },
};

/**
 * Android's "default voice for this locale" entries. Each measured to the hertz the same as one named voice
 * (en-US-language and iog both 233 Hz, and so on), so it is that speaker under a second ID, not another person.
 */
const ALIASES: Record<string, string> = {
    'en-GB-language': 'en-gb-x-gba', 'en-US-language': 'en-us-x-iog', 'en-AU-language': 'en-au-x-aua',
    'en-IN-language': 'en-in-x-enc', 'en-NG-language': 'en-ng-x-tfn',
};

/**
 * The speaker behind a voice ID: one key for a person however the engine offers them (on the phone, in the
 * cloud, or as a locale default). Choices are stored by speaker, so the cloud switch never changes who speaks.
 */
export function speakerOf(id: string): string {
    const bare = id.replace(/-(local|network)$/i, '');
    return ALIASES[bare] ?? bare;
}

/** The locale-default IDs that are this speaker under another name. */
export function aliasesOf(speaker: string): string[] {
    return Object.keys(ALIASES).filter(alias => ALIASES[alias] === speaker);
}

/** The measured entry for a voice ID, whichever of a speaker's IDs it is. */
function measured(id: string) {
    return MEASURED[speakerOf(id)] ?? MEASURED[id];
}

/** Measured gender, the gender a Samsung ID states ("SMTf00"), or 'unknown' for a voice this table has not met. */
export function voiceGender(id: string): VoiceGender {
    const known = measured(id)?.gender;
    if (known) return known;
    const samsung = /SMT([fm])\d/i.exec(id);
    return samsung ? (samsung[1].toLowerCase() === 'f' ? 'female' : 'male') : 'unknown';
}

/** Where a voice speaks from ("US", "UK", "Mainland China"), for grouping a long list by country. */
export function voiceRegion(id: string): string {
    const samsung = /^([a-z]{2,3})[-_]([a-z]{2})[-_]SMT/i.exec(id);
    const parts = id.split(/[-_]/);
    const code = (samsung?.[2] ?? (/^[a-z]{2}$/i.test(parts[1] ?? '') ? parts[1] : '')).toUpperCase();
    return code ? REGIONS[code] ?? code : '';
}

/**
 * Whether a voice synthesises in Google's cloud. One is used only while the cloud switch is on and the phone
 * is online (VoiceChoicePolicy); the same speaker's copy on the phone speaks otherwise.
 */
export function isCloudVoice(id: string): boolean {
    return /network/i.test(id);
}

/** Whether a voice is one of the app's own neural voices rather than one of the phone's (NeuralVoicePolicy). */
export function isNeuralVoice(id: string): boolean {
    return /-neural-/.test(id);
}

interface NamePool { female: string[]; male: string[]; neutral: string[]; }
const POOLS: Record<string, NamePool> = {
    en: {
        female: ['Amelia', 'Grace', 'Lily', 'Chloe', 'Hannah', 'Isla'],
        male: ['Oliver', 'James', 'Henry', 'Samuel', 'Thomas', 'Leo'],
        neutral: ['Alex', 'Sam', 'Jordan', 'Robin', 'Casey', 'Riley', 'Morgan', 'Quinn'],
    },
    zh: {
        female: ['Mei', 'Lin', 'Xiu', 'Hua', 'Yan', 'Jing'],
        male: ['Wei', 'Jun', 'Hao', 'Ming', 'Lei', 'Tao'],
        neutral: ['An', 'Yu', 'Ning', 'Qing', 'Xin', 'Le', 'Ping', 'Rui'],
    },
};
const LANGUAGES: Record<string, string> = {
    en: 'English', zh: 'Chinese', cmn: 'Chinese', yue: 'Cantonese', ja: 'Japanese', ko: 'Korean',
    es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', ru: 'Russian',
};
const REGIONS: Record<string, string> = {
    US: 'US', GB: 'UK', AU: 'Australia', IN: 'India', CA: 'Canada', IE: 'Ireland',
    CN: 'Mainland China', TW: 'Taiwan', HK: 'Hong Kong', SG: 'Singapore',
};

function hash(value: string): number {
    let result = 0;
    for (const character of value) result = (result * 31 + character.charCodeAt(0)) >>> 0;
    return result;
}

export function describeVoice(id: string): VoiceLabel {
    const known = measured(id);
    const samsung = /^([a-z]{2,3})[-_]([a-z]{2})[-_]SMT([fm])(\d+)/i.exec(id);
    const parts = id.split(/[-_]/);
    const base = (samsung?.[1] ?? parts[0] ?? '').toLowerCase();
    const regionCode = (samsung?.[2] ?? (/^[a-z]{2}$/i.test(parts[1] ?? '') ? parts[1] : '')).toUpperCase();
    const pool = POOLS[base === 'cmn' ? 'zh' : base] ?? POOLS.en;
    const gendered = samsung && (samsung[3].toLowerCase() === 'f' ? pool.female : pool.male);
    const name = samsung && gendered
        ? gendered[Number(samsung[4]) % gendered.length]
        : pool.neutral[hash(id) % pool.neutral.length];
    const language = LANGUAGES[base] ?? (/^[a-z]{2,3}$/.test(base) ? base.toUpperCase() : 'Unknown language');
    const place = regionCode ? `${language}, ${REGIONS[regionCode] ?? regionCode}` : language;
    // Pitch stays in the table as evidence for the gender; a person choosing a voice has no use for it.
    const detail = isNeuralVoice(id) ? `${place} · neural voice` : /network/i.test(id) ? `${place} · cloud only` : place;
    return { name: known?.name ?? name, detail };
}

/**
 * Labels for a list, every name unique.
 *
 * A measured voice keeps its name. An unmeasured one takes the first unused name from its language's pool, in
 * ID order so the same phone always shows the same names; when the pool runs out, or two measured voices would
 * collide (the same voice offered offline and in the cloud), the name is numbered.
 */
export function describeVoices(ids: string[]): VoiceLabel[] {
    const taken = new Set<string>();
    for (const id of ids) {
        const known = measured(id);
        if (known && !taken.has(known.name)) taken.add(known.name);
    }
    const labels = new Map<string, VoiceLabel>();
    for (const id of [...ids].sort()) {
        const label = describeVoice(id);
        if (measured(id)) { labels.set(id, label); continue; }
        const pool = poolFor(id);
        const free = pool.find(name => !taken.has(name));
        const name = free ?? label.name;
        taken.add(name);
        labels.set(id, { ...label, name });
    }
    // A measured voice keeps its plain name even when the same person is also offered in the cloud: the list it
    // appears in says which is which. Only unmeasured voices are numbered, and only if the pool ran out.
    const counts = new Map<string, number>();
    ids.filter(id => !measured(id)).forEach(id => {
        const name = labels.get(id)!.name;
        counts.set(name, (counts.get(name) ?? 0) + 1);
    });
    const seen = new Map<string, number>();
    return ids.map(id => {
        const label = labels.get(id)!;
        if (measured(id) || (counts.get(label.name) ?? 0) < 2) return label;
        const number = (seen.get(label.name) ?? 0) + 1;
        seen.set(label.name, number);
        return { ...label, name: `${label.name} ${number}` };
    });
}

/** Every name available for a voice with no measurement, in the language of the voice. */
function poolFor(id: string): string[] {
    const base = (id.split(/[-_]/)[0] ?? '').toLowerCase();
    const pool = POOLS[base === 'cmn' ? 'zh' : base] ?? POOLS.en;
    return [...pool.neutral, ...pool.female, ...pool.male];
}
