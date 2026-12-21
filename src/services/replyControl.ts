/**
 * The life of Listen's reply button: hold, let go, wait for the words, done. Kept out of React so the order of
 * native calls and every way a press can end are tested without a phone.
 *
 * Invariants: playback held by a press is always let go again, by the release, the time limit, reset() or a
 * recogniser that cannot hear replies; the button never waits for ever, because an answer that does not come
 * within ANSWER_MS is given up on, visibly.
 */

/** Just under the minute of audio native keeps (ReplyHold.LONGEST), so nothing said is cut without a sign. */
export const LONGEST_PRESS_MS = 58000;
/** A press may wait for the reply model's first load as well as its decode; longer than this means it was lost. */
export const ANSWER_MS = 15000;

export interface ReplyState {
    held: boolean;
    /** Let go, and the words are not back yet. */
    working: boolean;
    /** One short line for the wearer, or ''. */
    note: string;
}

export const RESTING: ReplyState = { held: false, working: false, note: '' };

export interface ReplyDependencies {
    /** Pause or resume whatever the phone is saying, on every output. */
    holdPlayback: (held: boolean) => Promise<void>;
    /** Resolves false when no running recogniser can hear a reply. */
    holdReply: (down: boolean) => Promise<boolean>;
    onState: (state: ReplyState) => void;
    report?: (message: string) => void;
    schedule?: (callback: () => void, ms: number) => () => void;
}

const timer = (callback: () => void, ms: number) => { const id = setTimeout(callback, ms); return () => clearTimeout(id); };

export class ReplyControl {
    private state = RESTING;
    /** Presses let go and not yet answered; native answers each exactly once, in order. */
    private waiting = 0;
    private press = 0;
    private cancelLimit: (() => void) | null = null;
    private cancelAnswer: (() => void) | null = null;

    constructor(private deps: ReplyDependencies) {}

    get held(): boolean { return this.state.held; }

    hold(down: boolean): void { if (down) this.begin(); else this.release(''); }

    /** Native has decoded a press; heard is false when it held nothing to say. */
    answered(heard: boolean): void {
        if (!this.waiting) return;
        this.waiting--;
        if (!this.waiting) this.clearAnswer();
        this.set({ working: this.waiting > 0, note: heard || this.state.held ? this.state.note : 'Nothing heard. Hold the button while you speak.' });
    }

    /** Listening ended: nothing is held and nothing more will be answered. */
    reset(): void {
        this.press++;
        this.clearLimit();
        this.clearAnswer();
        this.waiting = 0;
        if (this.state.held) this.quietly(this.deps.holdPlayback(false));
        this.set(RESTING);
    }

    private begin(): void {
        if (this.state.held) return;
        const press = ++this.press;
        this.set({ held: true, note: '' });
        // Playback first: the wearer cannot speak and listen at once, and a line paused here is not lost.
        this.quietly(this.deps.holdPlayback(true));
        this.cancelLimit = (this.deps.schedule ?? timer)(() => this.release('That was the longest reply. Hold again to go on.'), LONGEST_PRESS_MS);
        void this.deps.holdReply(true).catch(() => false).then(able => {
            if (able || press !== this.press) return;
            this.deps.report?.('reply refused: no recogniser is running for it');
            this.reset();
            this.set({ note: 'Not ready to reply yet. Try again in a moment.' });
        });
    }

    private release(note: string): void {
        if (!this.state.held) return;
        this.clearLimit();
        this.waiting++;
        this.quietly(this.deps.holdReply(false));
        this.quietly(this.deps.holdPlayback(false));
        this.clearAnswer();
        this.cancelAnswer = (this.deps.schedule ?? timer)(() => {
            this.cancelAnswer = null;
            this.waiting = 0;
            this.deps.report?.('reply never came back from the recogniser');
            this.set({ working: false, note: 'That reply was lost. Please say it again.' });
        }, ANSWER_MS);
        this.set({ held: false, working: true, note });
    }

    private clearLimit(): void { this.cancelLimit?.(); this.cancelLimit = null; }
    private clearAnswer(): void { this.cancelAnswer?.(); this.cancelAnswer = null; }
    private quietly(work: Promise<unknown>): void { work.catch(() => this.deps.report?.('reply: a native call failed')); }
    private set(change: Partial<ReplyState>): void { this.state = { ...this.state, ...change }; this.deps.onState(this.state); }
}

/** Why replying is not possible on this phone, for the screen, or '' when it is. */
export function replyBlocked(has: { build: boolean; sentences: boolean; voice: boolean }, language: string): string {
    if (!has.build) return 'Replying needs the latest build';
    if (!has.sentences) return 'Download Sentence accuracy in Settings to reply aloud';
    if (!has.voice) return `Install a ${language} voice in Settings to reply aloud`;
    return '';
}
