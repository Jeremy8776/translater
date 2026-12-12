/**
 * Comparison units for incremental recognition text.
 *
 * Splitting on whitespace alone is wrong for the project's primary language pair. Chinese
 * and Japanese are written without spaces, so a whole utterance arrives as a single token,
 * and any policy that counts or compares tokens silently stops working: nothing ever
 * reaches a minimum length, and successive hypotheses share no prefix.
 *
 * Scripts written without spaces are therefore segmented per character, which is the
 * granularity a streaming recogniser revises at. Everything else keeps word segmentation.
 *
 * Explicit code point ranges are used rather than `Intl.Segmenter` or `\p{Script=...}`
 * because this runs under Hermes on device, where neither is guaranteed, and a regex that
 * throws at module load would take the whole app down.
 */
const CONTINUOUS_SCRIPT = /[぀-ヿ㐀-䶿一-鿿豈-﫿ｦ-ﾟ]/;

/** True for characters from scripts that are written without spaces between words. */
function isContinuous(character: string): boolean {
    return CONTINUOUS_SCRIPT.test(character);
}

/** Words for spaced scripts, single characters for Chinese and Japanese. */
export function segment(text: string): string[] {
    const units: string[] = [];
    for (const chunk of text.trim().split(/\s+/)) {
        if (!chunk) continue;
        let buffer = '';
        // for..of iterates code points, so surrogate pairs are never split in half.
        for (const character of chunk) {
            if (isContinuous(character)) {
                if (buffer) { units.push(buffer); buffer = ''; }
                units.push(character);
            } else {
                buffer += character;
            }
        }
        if (buffer) units.push(buffer);
    }
    return units;
}

/** Reinsert spacing only where the original script uses it. */
export function joinSegments(units: string[]): string {
    return units.reduce((text, unit) => {
        if (!text) return unit;
        // Punctuation attaches to what precedes it: rejoining "你好！" with "，谢谢" must not insert a space.
        const spaced = !isContinuous(unit[0]) && !isContinuous(text[text.length - 1]) && /[\p{L}\p{N}]/u.test(unit[0]);
        return spaced ? `${text} ${unit}` : text + unit;
    }, '');
}

/**
 * Collapse recogniser stutter in Chinese: a run of three or more identical characters becomes one.
 * Measured through a speaker at 50 cm the streaming model produced "饭饭饭饭饭" and "制制制制制作";
 * genuine reduplication in speech (妈妈, 看看, 快快) is two characters and is kept.
 */
export function collapseStutter(text: string): string {
    return text.replace(/([㐀-䶿一-鿿豈-﫿])\1{2,}/g, '$1');
}

/**
 * Clean recogniser text before it is shown or translated: remove the model's literal silence token
 * ("十五号SIL好", "SIL詹尔" at 50 cm) and collapse stutter. Stutter came from the streaming caption model;
 * SenseVoice sentences keep real triple reduplication (来来来, 中中中, 坐坐坐 in family speech), so callers
 * pass stutter = false for them.
 */
export function cleanRecognized(text: string, stutter = true): string {
    // FireRedASR2 writes silence as "<sil>"; a live S24 entry was nothing else.
    const cleaned = text.replace(/<\s*sil\s*>/gi, ' ').replace(/SIL/g, ' ');
    return (stutter ? collapseStutter(cleaned) : cleaned).replace(/\s+/g, ' ').trim();
}

/** The leading run two segment lists agree on, used to detect what recognition has settled. */
export function commonSegmentPrefix(left: string[], right: string[]): string[] {
    const shared: string[] = [];
    for (let index = 0; index < Math.min(left.length, right.length); index++) {
        if (left[index] !== right[index]) break;
        shared.push(left[index]);
    }
    return shared;
}
