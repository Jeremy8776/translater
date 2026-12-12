/**
 * Who speaks: the one place that turns Settings into the voices handed to the phone.
 *
 * A choice is a speaker, not an engine ID. Each speaker can exist on the phone ("-local"), in Google's cloud
 * ("-network") and as a locale default; they are one person, so the cloud switch changes where the voice is
 * made and never who it is. Native receives an ordered list of IDs and speaks with the first one that is
 * installed and allowed (VoiceChoicePolicy), so every rule about preference lives here and is host-tested.
 *
 * Invariants:
 * - a list for a language only ever names voices of that language;
 * - the phone's copy of a speaker always follows their cloud copy, so losing the network keeps the person;
 * - the automatic picks end every list, so a choice that has been uninstalled degrades to the same gender;
 * - a neural voice ("en-neural-lena") is only ever spoken when chosen, so it leads its list. Native tries it
 *   first and the phone's voices after it say any line it cannot read (NeuralVoicePolicy).
 */
import { aliasesOf, describeVoices, isCloudVoice, isNeuralVoice, speakerOf, voiceGender, voiceRegion, VoiceGender } from './voiceNames';

export type Gender = 'female' | 'male';

/**
 * The automatic pick per gender, best first: Google's offline voices on the S24, ordered by ear and pitch
 * (docs/FLUID_INTERPRETATION.md, 14 September 2026). The first installed one in the wanted language speaks.
 */
export const AUTOMATIC: Record<Gender, string[]> = {
    female: ['en-us-x-iog', 'en-us-x-sfg', 'en-us-x-tpf', 'en-us-x-iob', 'en-gb-x-gba', 'en-gb-x-gbc', 'en-gb-x-gbg', 'cmn-cn-x-ssa', 'cmn-cn-x-ccc'],
    male: ['en-us-x-iol', 'en-us-x-tpd', 'en-us-x-iom', 'en-us-x-tpc', 'en-gb-x-rjs', 'en-gb-x-gbd', 'en-gb-x-gbb', 'cmn-cn-x-ccd', 'cmn-cn-x-cce'],
};

/** Accents listed first; the rest sit under "More voices" so the short list is the one people want. */
const MAIN_REGIONS = new Set(['US', 'UK', 'Mainland China']);

export interface Speaker {
    /** Stored in Settings: the speaker, with no engine suffix. */
    key: string;
    name: string;
    detail: string;
    gender: VoiceGender;
    /** "UK", "Mainland China": accents sit together in a list. */
    region: string;
    /** Shown in the short list rather than under "More voices". */
    main: boolean;
    /** No copy on this phone: speaks only while the cloud switch is on and there is internet. */
    cloudOnly: boolean;
}

/** One settings key shape: "en:female". */
export function voiceKey(language: string, gender: Gender): string {
    return `${language}:${gender}`;
}

/** "en" or "zh" for a speaker or voice ID; Google calls Mandarin "cmn". */
function languageOf(id: string): string {
    const base = (id.split(/[-_]/)[0] ?? '').toLowerCase();
    return base === 'cmn' ? 'zh' : base;
}

/**
 * Every engine ID a speaker may be installed under, in the order to try them. Only Google's named voices
 * ("en-us-x-iog") come in pairs; any other ID (Samsung's, a locale default) is its own single voice.
 */
export function variants(speaker: string, cloud: boolean): string[] {
    if (!speaker) return [];
    if (!/-x-/.test(speaker)) return [speaker];
    return [...(cloud ? [`${speaker}-network`] : []), `${speaker}-local`, ...aliasesOf(speaker)];
}

/**
 * The speakers a phone offers, from its installed voice IDs: one row per person, named, short list first.
 * A speaker with no copy on the phone is offered only while the cloud switch is on.
 */
export function listSpeakers(installed: string[], cloud: boolean): Speaker[] {
    const groups = new Map<string, string[]>();
    for (const id of installed) {
        const key = speakerOf(id);
        groups.set(key, [...(groups.get(key) ?? []), id]);
    }
    const rows = [...groups.entries()].map(([key, ids]) => {
        const local = ids.find(id => !isCloudVoice(id));
        return { key, shown: local ?? ids[0], cloudOnly: !local };
    }).filter(row => cloud || !row.cloudOnly);
    const labels = describeVoices(rows.map(row => row.shown));
    const speakers = rows.map((row, index) => {
        const gender = voiceGender(row.shown);
        return {
            key: row.key, name: labels[index].name, detail: labels[index].detail, gender, cloudOnly: row.cloudOnly,
            region: voiceRegion(row.shown),
            // An unmeasured voice may be anyone, so it never crowds the short list. The app's own voices have
            // no accent region and are the reason their pack was downloaded, so they are always in it.
            main: gender !== 'unknown' && (MAIN_REGIONS.has(voiceRegion(row.shown)) || isNeuralVoice(row.shown)),
        };
    });
    // A language with nothing from the main accents would otherwise show an empty short list.
    const anyMain = speakers.some(speaker => speaker.main);
    return speakers
        .sort((left, right) => left.region.localeCompare(right.region) || left.name.localeCompare(right.name))
        .map(speaker => ({ ...speaker, main: anyMain ? speaker.main : true }));
}

/** The speaker "automatic" means for a gender on this phone, so Settings can say who that is. */
export function automaticSpeaker(speakers: Speaker[], language: string, gender: Gender): Speaker | undefined {
    for (const key of AUTOMATIC[gender]) {
        const found = languageOf(key) === language && speakers.find(speaker => speaker.key === key && !speaker.cloudOnly);
        if (found) return found;
    }
    return undefined;
}

/**
 * The voices to try for one utterance, best first: the speaker chosen in Settings, then the automatic picks.
 *
 * A clause whose pitch could not be judged takes the women's choice. It used to pass no choice at all, which
 * fell through to the phone's default voice (a woman's) and made Settings look ignored at random.
 */
export function preference(chosen: Record<string, string>, language: string, gender: Gender | undefined, cloud: boolean): string[] {
    const voiced = gender ?? 'female';
    const picked = speakerOf(chosen[voiceKey(language, voiced)] ?? '');
    const speakers = [picked, ...AUTOMATIC[voiced]].filter(key => key && languageOf(key) === language);
    return [...new Set(speakers.flatMap(key => variants(key, cloud)))];
}

/** One named speaker with no gender involved (take turns): their voices, or nothing for automatic. */
export function preferenceForSpeaker(speaker: string, cloud: boolean): string[] {
    return variants(speakerOf(speaker ?? ''), cloud);
}
