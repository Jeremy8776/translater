import type { TranslationEngine } from './translationEngine';
import { repeatsEarlier, runsAway } from './translationLeak';

/**
 * Translates one line with the lines before it as context, and catches the model rendering that context
 * instead of the line. Shared by the conversation and by replies inside Listen, so both are guarded alike.
 *
 * Invariant: a caller never speaks a result whose ranOn is true; it holds words nobody said.
 */

/** Earlier lines given to translation; two fixed pronouns and tense on the family-zh bench. */
const CONTEXT_LINES = 2;

export interface Line { original: string; translated: string; from: string; to: string; status: string }

export interface LineTranslation { text: string; ranOn: boolean }

/** The latest lines in the same source language, oldest first. `before` must already end where this line begins. */
export function contextLines<T extends Line>(before: T[], from: string): T[] {
    return before.filter(other => other.from === from && other.original).slice(-CONTEXT_LINES);
}

export async function translateLine(
    deps: { engine: TranslationEngine; now: () => number; signal: AbortSignal; report?: (message: string) => void },
    line: Pick<Line, 'original' | 'from' | 'to'>, earlier: Line[],
): Promise<LineTranslation> {
    const { engine, now, signal } = deps;
    const context = earlier.map(other => other.original);
    const began = now();
    let outcome = await engine.translate({ text: line.original, from: line.from, to: line.to, signal, context });
    const first = now() - began;
    const previous = earlier.filter(other => other.status === 'complete' && other.to === line.to);
    const repeats = () => repeatsEarlier(outcome.text, previous.map(other => other.translated), line.original, previous.map(other => other.original));
    if (context.length && !signal.aborted && (runsAway(outcome.text, line.original) || repeats())) {
        // The model rendered its context instead of this line; the line alone is the safer translation.
        const retried = now();
        outcome = await engine.translate({ text: line.original, from: line.from, to: line.to, signal, context: [] });
        deps.report?.(`translation repeated its context after ${first} ms, retried in ${now() - retried} ms`);
    }
    return { text: outcome.text, ranOn: runsAway(outcome.text, line.original) };
}
