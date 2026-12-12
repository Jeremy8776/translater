/**
 * Translated audio waits for a gap in the room.
 *
 * On the S24 the phone spoke a clause's translation while the same person was still talking, and its
 * loudspeaker masked their next sentence before any echo canceller could help ("How many did you
 * make?" and "We will never finish them tonight" were lost in fixed-timing trials). Captions do not
 * wait; only audio does, and never longer than maxWaitMs, so a long monologue is still translated.
 * The voice detector already holds "speaking" through short breaths, so no extra settle time is added.
 */
export interface QuietOptions {
    maxWaitMs: number;
    pollMs?: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** Resolves with how long it waited: at once when the room is quiet, otherwise at the first gap or the limit. */
export async function waitForQuiet(isSpeaking: () => boolean, options: QuietOptions): Promise<number> {
    const now = options.now ?? Date.now;
    const sleep = options.sleep ?? defaultSleep;
    const started = now();
    while (isSpeaking() && now() - started < options.maxWaitMs) await sleep(options.pollMs ?? 50);
    return now() - started;
}
