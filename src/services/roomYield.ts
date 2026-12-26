/**
 * Face to face speech gives way to people, and does not give way to itself.
 *
 * Two rules, both only where the mode plan says the phone yields to the room:
 * - A translation waits for a gap (gap()), and the lines that wait are said together at it. Dropping a line when
 *   someone was talking left 2 of 21 heard in a live session (S24, 23/12/2026); on that session's recording,
 *   waiting says 20 of them.
 * - Someone who keeps talking over a line for BARGE_IN_MS pauses it. If they go on while the phone is silent they
 *   are a person: the line stops, and is said once more at the next gap. If the talking ends with the phone's
 *   voice, the line carries on from the same place, and its own sound does not pause it again.
 *
 * Why a pause: the echo canceller needs up to a second to settle after each line starts, and until then the voice
 * detector hears the phone (10 of 28 recorded lines with nobody talking, for over half a second). Neither the waveform nor the words tell
 * that from a person, but the phone cannot hear itself while it is silent. The detector then cleared within 0.74 s.
 *
 * Invariants: a paused line is always resumed, stopped or released; nothing is paused while nothing plays.
 */

/** How long someone must keep talking over playback before it pauses. */
export const BARGE_IN_MS = 500;
/** Talking that outlasts the phone's voice by this long is a person. The phone is silent meanwhile, so waiting costs them nothing. */
export const PROBE_MS = 1000;
/** A line older than this is no longer worth saying; its caption stays. */
export const LINE_LIFE_MS = 12000;
/** A line that was talked over waits this much longer, so that an answer to it is recognised first and it is not repeated. */
export const AGAIN_SETTLE_MS = 700;
/** Room reverberation, and playback the clock cannot place exactly. */
const EDGE_MS = 500;
/** Lines are remembered this long after they end, for a decode that arrives late. */
const KEEP_MS = 30000;

export interface RoomPlayer { pause: () => void; /** Carry on, without lowering the voice for its own sound. */ resume: () => void; release: () => void; stop: () => void }
export interface RoomClock { now: () => number; schedule: (run: () => void, ms: number) => unknown; cancel: (handle: unknown) => void }

const REAL: RoomClock = { now: () => Date.now(), schedule: (run, ms) => setTimeout(run, ms), cancel: handle => clearTimeout(handle as ReturnType<typeof setTimeout>) };

interface Line { from: number; to: number | null; own: boolean; interrupted: boolean }

export class RoomYield {
    private speaking = false;
    private playing: Line[] = [];
    /** Lines the phone was shown to be hearing itself say. */
    private overheard: Line[] = [];
    private paused = false;
    /** Whether the player was asked for anything that has to be undone. */
    private held = false;
    private timer: unknown = null;
    private waiting: (() => void)[] = [];

    constructor(private player: RoomPlayer, private report: (message: string) => void = () => undefined, private clock: RoomClock = REAL) { }

    /** The voice detector's state changed. */
    activity(speaking: boolean): void {
        this.speaking = speaking;
        if (speaking) { this.arm(); return; }
        this.disarm();
        if (this.paused) this.carryOn();
        this.wake();
    }

    /** A line starts playing. Returns the function to call when it has ended, which says whether a person stopped it. */
    begin(): () => boolean {
        const line: Line = { from: this.clock.now(), to: null, own: false, interrupted: false };
        this.playing.push(line);
        if (this.speaking) this.arm();
        return () => {
            line.to = this.clock.now();
            this.playing = this.playing.filter(item => item !== line);
            if (!this.playing.length) this.settle();
            return line.interrupted;
        };
    }

    /** Resolves when nobody is talking; for a line that was talked over, once it has stayed so for AGAIN_SETTLE_MS. */
    async gap(again = false): Promise<void> {
        for (;;) {
            while (this.speaking) await new Promise<void>(resolve => { this.waiting.push(resolve); });
            if (!again) return;
            await new Promise<void>(resolve => { this.clock.schedule(resolve, AGAIN_SETTLE_MS); });
            if (!this.speaking) return;
        }
    }

    /** Whether words heard over this span were the phone's own voice, as a pause showed. */
    heardItself(span: { from: number; to: number }): boolean {
        return this.overheard.some(line => span.from >= line.from - EDGE_MS && span.to <= (line.to ?? Infinity) + EDGE_MS);
    }

    /** Capture ended: nobody is talking and nothing will be paused. */
    reset(): void {
        this.speaking = false;
        this.playing = [];
        this.overheard = [];
        this.settle();
        this.wake();
    }

    private wake(): void { this.waiting.splice(0).forEach(resolve => resolve()); }

    private arm(): void {
        if (this.timer !== null || this.paused || !this.playing.length || this.playing.some(line => line.own)) return;
        this.timer = this.clock.schedule(() => {
            this.timer = null;
            this.paused = this.held = true;
            this.player.pause();
            this.timer = this.clock.schedule(() => this.yieldTo(), PROBE_MS);
        }, BARGE_IN_MS);
    }

    /** The talking went on without the phone: a person. */
    private yieldTo(): void {
        this.timer = null;
        this.paused = false;
        this.playing.forEach(line => { line.interrupted = true; });
        this.report('speech stopped: someone kept talking over it');
        this.player.stop();
    }

    /** The talking stopped with the phone, so it was the phone, or someone who has finished. Either way there is room. */
    private carryOn(): void {
        this.paused = false;
        const now = this.clock.now();
        this.playing.forEach(line => { line.own = true; });
        this.overheard = [...this.overheard.filter(line => line.to === null || now - line.to < KEEP_MS), ...this.playing];
        this.report('speech carried on: the room went quiet when it paused');
        this.player.resume();
    }

    /** No line is left to pause or resume. */
    private settle(): void {
        this.disarm();
        if (this.held) this.player.release();
        this.paused = this.held = false;
    }

    private disarm(): void {
        if (this.timer === null) return;
        this.clock.cancel(this.timer);
        this.timer = null;
    }
}
