/**
 * Whether a translation repeats an earlier translation, which is how Hy-MT2 leaks its context: given a
 * garbled or near-empty clause it renders the reference lines instead. Both leaks measured on the S24
 * (docs/FLUID_INTERPRETATION.md) copied the translations just before them:
 * - "中午吃的撒。" as "It's time to eat lunch. Alright, you must be hungry now." after "Then you must be hungry."
 * - "那天我这好就不题，我就接吧。" as "On the afternoon of the 18th at around 3 PM, Gao Hong Station." after
 *   "At around 3 p.m. on the 18th," and "Gao Hong Station."
 * An earlier translation counts when it has at least three units, half of them reappear, and the speaker did
 * not repeat themselves nearly as much. People do: "Can I have a fork?" after "Can I have a knife?" is right to
 * repeat, and judging the translations alone called 12 of 48 such lines leaks, each costing a second translation
 * (config/test-conversations/near-repeats.tsv). It also let "Just water for me" pass as 请给我一些餐巾纸 after
 * "Could we have some more napkins?", at 55% against a limit then of 60%. Units are words
 * in English and overlapping character pairs in Chinese: split on spaces, a whole Chinese translation was
 * one "word", so leaks in English-to-Chinese translation could never be caught.
 *
 * A leak can also reword and merge several earlier lines, so no single one passes the rule above. The room
 * run of 13/12/2026 heard "好上哪了" and gave "How is he? Everyone hasn't seen him in years. My cousin is in
 * college this year." after two lines it shares only 4 of 9 words with each. Given the source line, a
 * translation also counts as a leak when it is far longer than its source (more than LONGER times its
 * units) and at least half of its distinct units come from the earlier translations. A long, faithful
 * translation of a short line is rare, and one made mostly of the context's words rarer.
 */
const MIN_WORDS = 3;
const SHARED = 0.5;
/** How much more of an earlier line the translation must repeat than the speaker did. */
const BEYOND_SPEAKER = 0.4;
const LONGER = 2;
const FROM_CONTEXT = 0.5;
const HAN = /[㐀-䶿一-鿿豈-﫿]/;

function words(text: string): string[] {
    const units: string[] = [];
    for (const chunk of text.toLowerCase().replace(/\./g, '').split(/[^\p{L}\p{N}']+/u).filter(Boolean)) {
        const han = [...chunk].filter(character => HAN.test(character));
        if (!han.length) { units.push(chunk); continue; }
        if (han.length === 1) units.push(han[0]);
        for (let index = 0; index + 1 < han.length; index++) units.push(han[index] + han[index + 1]);
    }
    return units;
}

/**
 * A translation many times longer than its source: the model ran on. In a live S24 run (14/12/2026) a
 * 4-character fragment, all that survived of speech masked by the phone's own playback, came back as 49
 * Chinese characters. A faithful translation stays within about 2 units per source unit (English words to
 * Chinese character pairs, or back); RUNAWAY leaves wide room for that.
 */
const RUNAWAY = 8;

export function runsAway(output: string, source: string): boolean {
    return words(output).length > RUNAWAY * Math.max(2, words(source).length);
}

/** The share of an earlier line's units that a later line has too. */
function share(previous: string[], later: Set<string>): number {
    return previous.length ? previous.filter(word => later.has(word)).length / previous.length : 0;
}

/** earlierSources are what was said for each earlier translation, in the same order. */
export function repeatsEarlier(output: string, earlier: string[], source?: string, earlierSources: string[] = []): boolean {
    const heard = new Set(words(output));
    if (source !== undefined && heard.size > LONGER * Math.max(1, words(source).length)) {
        const context = new Set(earlier.flatMap(words));
        if ([...heard].filter(word => context.has(word)).length / heard.size >= FROM_CONTEXT) return true;
    }
    const said = new Set(words(source ?? ''));
    return earlier.some((previous, index) => {
        const previousWords = words(previous);
        if (previousWords.length < MIN_WORDS) return false;
        const repeated = share(previousWords, heard);
        return repeated >= SHARED && repeated - share(words(earlierSources[index] ?? ''), said) >= BEYOND_SPEAKER;
    });
}
