import type { LanguageRun } from './languageDetection';

/**
 * Speaker mode's direction. The wearer may speak either language of the pair; the first sentence heard in
 * one of them fixes the direction until the conversation ends. After that, anything in the other language
 * is the phone's own playback (or the other person) and is dropped, so the phone never translates its own
 * voice back. Jeremy chose this over dropping by playback timing (14/12/2026): switching language means
 * ending the conversation and starting again, but no echo can pass.
 */
export interface LockResult {
    /** The wearer's language from now on, or null while nothing in either language has been heard. */
    locked: string | null;
    /** The wearer's words, as one line, or '' when nothing is left to translate. */
    text: string;
    /** Runs dropped because they were in the other language or, before the lock, in neither. */
    dropped: number;
}

export function lockRuns(runs: LanguageRun[], locked: string | null, pair: [string, string], join: (texts: string[]) => string): LockResult {
    // Before the lock, the first run in either language decides; a run in neither (numbers, a name) cannot.
    const language = locked ?? runs.find(run => run.language === pair[0] || run.language === pair[1])?.language ?? null;
    if (!language) return { locked: null, text: '', dropped: runs.length };
    const opposite = language === pair[0] ? pair[1] : pair[0];
    const kept = runs.filter(run => run.language !== opposite);
    return { locked: language, text: kept.length ? join(kept.map(run => run.text)) : '', dropped: runs.length - kept.length };
}

/**
 * The direction Speaker mode shows: the newest line's language, else null before anything was said.
 * A kept transcript shows its own last direction until the new conversation locks.
 */
export function shownDirection(entries: { from: string; to: string }[]): { from: string; to: string } | null {
    const last = entries[entries.length - 1];
    return last ? { from: last.from, to: last.to } : null;
}

/** One press of Speaker mode's hold button, wall-clock ms; to is null while still held. */
export interface Hold { from: number; to: number | null; }

/** How long after letting go a phrase with no audio span is still the wearer's: the final decode lands then. */
export const RELEASE_GRACE_MS = 2000;

/**
 * How close to letting go a piece must end to be the press's last. Letting go commits the open window, so its
 * last clause ends where the window ended, at the release; a capture chunk and the hop to the native thread
 * move that by tens of ms, never by half a second.
 */
export const RELEASE_END_SLACK_MS = 500;

/** Whether a piece is the last of the latest press: the button is up and the piece's audio reaches the release. */
export function endsPress(holds: Hold[], span: { from: number; to: number } | null): boolean {
    const last = holds[holds.length - 1];
    return !!last && last.to !== null && !!span && span.to >= last.to - RELEASE_END_SLACK_MS;
}

/**
 * Whether a phrase was spoken while the button was held. With the audio's span (the sentence model gives it),
 * any overlap with a hold counts, since the recogniser reaches back a little before the press. Without one,
 * the moment it arrived is used, with RELEASE_GRACE_MS for the decode after letting go.
 */
export function spokenWhileHeld(holds: Hold[], span: { from: number; to: number } | null, now: number): boolean {
    return holds.some(hold => span
        ? span.to > hold.from && (hold.to === null || span.from < hold.to)
        : now >= hold.from && (hold.to === null || now <= hold.to + RELEASE_GRACE_MS));
}
