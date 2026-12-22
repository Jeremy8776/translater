import { LANGUAGES } from '../config/languages';
import { joinSegments, segment } from './textSegments';

/** Writing systems we can tell apart from the characters alone. */
export type Script = 'han' | 'kana' | 'hangul' | 'latin' | 'cyrillic';

const RANGES: { script: Script; test: RegExp }[] = [
    { script: 'kana', test: /[぀-ゟ゠-ヿｦ-ﾟ]/ },
    { script: 'hangul', test: /[가-힯ᄀ-ᇿ㄰-㆏]/ },
    { script: 'han', test: /[㐀-䶿一-鿿豈-﫿]/ },
    { script: 'cyrillic', test: /[Ѐ-ӿ]/ },
    { script: 'latin', test: /[A-Za-zÀ-ɏ]/ },
];

/** Which catalogue languages each script can belong to. */
const SCRIPT_LANGUAGES: Record<Script, string[]> = {
    han: ['CHINESE', 'JAPANESE'],
    kana: ['JAPANESE'],
    hangul: ['KOREAN'],
    latin: ['ENGLISH', 'SPANISH', 'FRENCH', 'GERMAN'],
    cyrillic: [],
};

/** Count characters per script, ignoring digits, spaces and punctuation. */
export function scriptCounts(text: string): Partial<Record<Script, number>> {
    const counts: Partial<Record<Script, number>> = {};
    for (const character of text) {
        const match = RANGES.find(range => range.test.test(character));
        if (match) counts[match.script] = (counts[match.script] ?? 0) + 1;
    }
    return counts;
}

/**
 * Scripts that identify a language on sight. Japanese mixes kana with the same ideographs
 * Chinese uses, and a kanji-heavy sentence contains more Han than kana, so counting would
 * call it Chinese. Any kana at all rules Chinese out, which makes presence decisive rather
 * than a tie-break.
 */
const EXCLUSIVE: Script[] = ['kana', 'hangul'];

/** The script the text is written in, or null when there is nothing to judge. */
export function dominantScript(text: string): Script | null {
    const counts = scriptCounts(text);
    const exclusive = EXCLUSIVE.find(script => (counts[script] ?? 0) > 0);
    if (exclusive) return exclusive;
    let best: Script | null = null;
    let highest = 0;
    for (const [script, count] of Object.entries(counts) as [Script, number][]) {
        if (count > highest) { best = script; highest = count; }
    }
    return best;
}

/**
 * Work out which of the conversation's two languages was just spoken.
 *
 * Direction should come from what was said, not from a button, because at a table nobody
 * announces their turn. Characters settle it outright between different writing systems,
 * which covers the Chinese and English pair this project targets.
 *
 * It deliberately gives up rather than guessing when both candidates share an alphabet,
 * for example English against French. Guessing there would translate a sentence into the
 * language it is already in, which is worse than falling back to the speaker's identity.
 * Telling those apart needs a statistical model, not a character range.
 */
export function detectLanguage(text: string, candidates: string[]): string | null {
    const script = dominantScript(text);
    if (!script) return null;
    const possible = SCRIPT_LANGUAGES[script] ?? [];
    const matches = candidates.filter(candidate => possible.includes(candidate.trim().toUpperCase()));
    return matches.length === 1 ? matches[0] : null;
}

/**
 * Choose the translation direction for a phrase.
 *
 * Language is the primary signal. Speaker identity is the fallback, because a speaker who
 * has been identified is still worth trusting when the text alone is inconclusive, and an
 * unidentified speaker with inconclusive text is treated as the other party so their words
 * reach the wearer's ears rather than being read back to them.
 */
export function resolveDirection(
    text: string,
    selfLanguage: string,
    otherLanguage: string,
    isSelf: boolean | null,
): { from: string; to: string; source: 'language' | 'speaker' } {
    const detected = detectLanguage(text, [selfLanguage, otherLanguage]);
    if (detected === selfLanguage) return { from: selfLanguage, to: otherLanguage, source: 'language' };
    if (detected === otherLanguage) return { from: otherLanguage, to: selfLanguage, source: 'language' };
    return isSelf === true
        ? { from: selfLanguage, to: otherLanguage, source: 'speaker' }
        : { from: otherLanguage, to: selfLanguage, source: 'speaker' };
}

/** Whether every word is in this language and none in the other; false when their alphabets cannot tell them apart. */
export function whollyIn(text: string, language: string, other: string): boolean {
    const pair = [language, other];
    return detectLanguage(text, pair) === language && segment(text).every(unit => detectLanguage(unit, pair) !== other);
}

export interface LanguageRun { text: string; language: string | null; }

/** A run shorter than this is a borrowed word or a stray token, not a change of speaker. */
const MIN_RUN_UNITS = 2;

function coalesce(runs: { units: string[]; language: string | null }[]) {
    const merged: { units: string[]; language: string | null }[] = [];
    for (const run of runs) {
        const last = merged[merged.length - 1];
        if (last && (last.language === run.language || run.language === null || last.language === null)) {
            last.units.push(...run.units);
            last.language = last.language ?? run.language;
        } else merged.push({ units: [...run.units], language: run.language });
    }
    return merged;
}

/**
 * Split recognised text into consecutive runs of one language.
 *
 * One recogniser hears the whole table, so when people switch or answer each other quickly a
 * single phrase can hold English and Chinese. Translating it in one direction garbles half of
 * it. Units come from textSegments (words, or single Chinese characters); digits and other
 * unreadable units join their neighbours; a run under MIN_RUN_UNITS is absorbed, so a borrowed
 * word such as "WiFi" inside Chinese stays Chinese. This separates alternating speech, not two
 * people talking at the same instant, which a single mixed audio stream cannot untangle.
 */
export function splitByLanguage(text: string, candidates: string[]): LanguageRun[] {
    let runs = coalesce(segment(text).map(unit => ({ units: [unit], language: detectLanguage(unit, candidates) })));
    while (runs.length > 1) {
        const index = runs.findIndex(run => run.units.length < MIN_RUN_UNITS);
        if (index === -1) break;
        const host = runs[index > 0 ? index - 1 : 1];
        host.units = index > 0 ? [...host.units, ...runs[index].units] : [...runs[index].units, ...host.units];
        runs.splice(index, 1);
        runs = coalesce(runs);
    }
    return runs.map(run => ({ text: joinSegments(run.units), language: run.language }));
}

/** Lone sounds, pronouns and particles; a lone 我 became its own entry through the phone speaker at 50 cm. */
const FILLERS = new Set(['嗯', '啊', '呃', '哦', '噢', '唉', '哎', '诶', '呀', '我', '你', '他', '她', '它', '的', '了', '吗', '呢', '吧',
    'UM', 'UH', 'ER', 'AH', 'OH', 'HM', 'MM']);

/**
 * A phrase with nothing to translate: a lone filler sound, or a lone Latin fragment of one or two
 * letters. At 50 cm the recogniser produced "M" and "AS" from fragments, which became entries and
 * spoken output. A single meaningful Chinese character (好, 对) is kept.
 */
export function isNoisePhrase(text: string): boolean {
    const units = segment(text.replace(/[^\p{L}\p{N}\s]/gu, ' '));
    if (units.length === 0) return true;
    if (units.length > 1) return false;
    const unit = units[0].toUpperCase();
    return FILLERS.has(unit) || (/^[A-Z]{1,2}$/.test(unit) && unit !== 'OK' && unit !== 'NO' && unit !== 'HI');
}

/** Present the catalogue entry for a detected language, for captions. */
export function describeLanguage(id: string | null): string {
    return LANGUAGES.find(language => language.id === id)?.name ?? 'Unknown';
}
