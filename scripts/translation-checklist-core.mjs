// Stage 3 translation checklist: the pure part, so it can be tested without a phone or a model.
//
// A check is one row of config/translation-checklist.tsv: a line of a scripted conversation, a kind
// (name, number, negation, kinship, dialect, meaning), a pattern the translation must match and an
// optional pattern it must not match. Patterns are case-insensitive regular expressions with `|` for
// alternatives. Every line also gets two automatic checks: the output is in the target language
// ("language"), and it does not repeat the translation of one of the two lines before it ("leak", the
// app's own verdict, passed in so this file does not load TypeScript).
//
// An error is a failed check. Counts are per kind and per direction, so "Q8_0 makes fewer number
// errors English to Chinese" can be read off the table rather than off a side-by-side read.

export const KINDS = ['name', 'number', 'negation', 'kinship', 'dialect', 'meaning', 'language', 'leak'];
const HAN = /[一-鿿]/;
const LATIN_WORD = /[A-Za-z]{2,}/g;

/** Parse the checklist TSV into checks keyed by "script|line". */
export function parseChecklist(text) {
    const [header, ...body] = text.replace(/^﻿/, '').split(/\r?\n/).filter(line => line.trim());
    const names = header.split('\t');
    const checks = new Map();
    for (const line of body) {
        const cells = Object.fromEntries(line.split('\t').map((cell, index) => [names[index], cell]));
        if (!KINDS.includes(cells.kind)) throw new Error(`unknown kind ${cells.kind} in: ${line}`);
        const check = {
            kind: cells.kind,
            must: new RegExp(cells.must, 'i'),
            not: cells.not ? new RegExp(cells.not, 'i') : null,
            note: cells.note ?? '',
        };
        const key = `${cells.script}|${cells.line}`;
        if (!checks.has(key)) checks.set(key, []);
        checks.get(key).push(check);
    }
    return checks;
}

/** True when the text is in the target language: English with no Han, Chinese with little Latin. */
export function inTargetLanguage(text, to) {
    if (!text.trim()) return false;
    if (to === 'EN') return !HAN.test(text);
    // Names such as Daniel may stay in Latin script; a whole English sentence may not.
    return HAN.test(text) && (text.match(LATIN_WORD) ?? []).length <= 2;
}

/**
 * Score one translated line. earlier is the final translations of the lines before it in the same
 * script and direction, oldest first; repeatsEarlier is the app's leak verdict (translationLeak.ts), given
 * the source line as the app gives it.
 * Returns one result per check: { kind, pass, note }.
 */
export function scoreLine(translation, to, checks, earlier, repeatsEarlier, source, earlierSources = []) {
    // The model writes "Don’t" as often as "Don't"; the patterns are typed with a straight apostrophe.
    const plain = translation.replace(/’/g, "'");
    const results = (checks ?? []).map(check => ({
        kind: check.kind,
        pass: check.must.test(plain) && !(check.not && check.not.test(plain)),
        note: check.note,
    }));
    results.push({ kind: 'language', pass: inTargetLanguage(translation, to), note: `in ${to}` });
    results.push({ kind: 'leak', pass: !repeatsEarlier(translation, earlier.slice(-2), source, earlierSources.slice(-2)), note: 'repeats an earlier line' });
    return results;
}

/** Add one line's results to a tally of { checks, errors } per direction and kind. */
export function tally(totals, direction, results) {
    for (const result of results) {
        const key = `${direction}|${result.kind}`;
        const entry = totals.get(key) ?? { checks: 0, errors: 0 };
        entry.checks += 1;
        if (!result.pass) entry.errors += 1;
        totals.set(key, entry);
    }
    return totals;
}
