/**
 * Translated audio waits for a gap in the room.
 *
 * On the S24 the phone spoke a clause's translation while the same person was still talking, and its
 * loudspeaker masked their next sentence before any echo canceller could help ("How many did you
 * make?" and "We will never finish them tonight" were lost in fixed-timing trials). Captions do not
 * wait; only audio does, and never longer than maxWaitMs, so a long monologue is still translated.
 *
 * The voice detector reports quiet after 0.3 s of silence, which is shorter than the pause between two
 * sentences. Speaker mode played the first sentence in that pause and masked the next one ("Can I charge
 * it here?" heard as "Can I.", S24, 15/12/2026), so a caller may also ask for settleMs of quiet first.
 */
export interface QuietOptions {
    maxWaitMs: number;
    /** How long the room must have been quiet, by quietSince, before audio may start. 0 or absent: at once. */
    settleMs?: number;
    /** When the room last went quiet (ms, on the now() clock); needed with settleMs. */
    quietSince?: () => number;
    pollMs?: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** Resolves with how long it waited: at once when the room is settled, otherwise at the first settled gap or the limit. */
export async function waitForQuiet(isSpeaking: () => boolean, options: QuietOptions): Promise<number> {
    const now = options.now ?? Date.now;
    const sleep = options.sleep ?? defaultSleep;
    const settle = options.settleMs ?? 0;
    const settled = () => !isSpeaking() && (settle <= 0 || !options.quietSince || now() - options.quietSince() >= settle);
    const started = now();
    while (!settled() && now() - started < options.maxWaitMs) await sleep(options.pollMs ?? 50);
    return now() - started;
}
