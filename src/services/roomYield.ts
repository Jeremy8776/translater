/**
 * Face to face speech gives way to people. Captions lead the conversation: the other person reads the
 * words as they are spoken, so they often reply before the translation is ready to play. Playing it then
 * talks over them, and they talk back over it.
 *
 * Two rules, both only where the mode plan says the phone yields to the room:
 * - A line ready to play while someone is talking is dropped after a short grace, not queued. Whoever is
 *   talking has read it already; the caption stays on screen and a tap replays it.
 * - Someone who starts talking while a line plays stops it, once they have kept talking for BARGE_IN_MS.
 *   Native playback already ducks to 35% on the first frame of room speech; the hold keeps a cough or a
 *   short echo the canceller missed from cutting a line off.
 *
 * Invariants: stop() is called at most once per stretch of room speech, and never while nothing plays.
 */

/** How long a ready line waits for a breath before it is dropped. The voice detector already bridges short pauses. */
export const YIELD_GRACE_MS = 300;
/** How long someone must keep talking over playback before it stops. */
export const BARGE_IN_MS = 500;

type Schedule = (run: () => void, ms: number) => unknown;
type Cancel = (handle: unknown) => void;

export class BargeIn {
    private speaking = false;
    private playing = 0;
    private timer: unknown = null;

    constructor(
        private readonly stop: () => void,
        private readonly schedule: Schedule = (run, ms) => setTimeout(run, ms),
        private readonly cancel: Cancel = handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
        private readonly holdMs = BARGE_IN_MS,
    ) { }

    /** The voice detector's state changed. */
    activity(speaking: boolean): void {
        this.speaking = speaking;
        if (speaking) this.arm(); else this.disarm();
    }

    /** A line started playing. */
    begin(): void {
        this.playing++;
        if (this.speaking) this.arm();
    }

    /** A line finished, failed or was stopped. */
    end(): void {
        this.playing = Math.max(0, this.playing - 1);
        if (!this.playing) this.disarm();
    }

    /** Capture ended: nothing is talking and nothing will be stopped. */
    reset(): void {
        this.speaking = false;
        this.playing = 0;
        this.disarm();
    }

    private arm(): void {
        if (this.timer !== null || !this.playing) return;
        this.timer = this.schedule(() => {
            this.timer = null;
            if (this.speaking && this.playing) this.stop();
        }, this.holdMs);
    }

    private disarm(): void {
        if (this.timer === null) return;
        this.cancel(this.timer);
        this.timer = null;
    }
}
