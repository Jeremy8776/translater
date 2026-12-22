/**
 * When a transcript scrolls to its newest line by itself, and when it leaves the reader where they are.
 *
 * It follows the newest line until the reader scrolls back. From then on new lines arrive below without
 * moving anything. Once the transcript has not been touched for RETURN_MS it goes back to the newest line:
 * at once if something new arrived meanwhile, otherwise when the next line does, so nothing moves for no
 * reason. Scrolling down to the end by hand also starts following again.
 *
 * Scroll events do not say who caused them. Our own scrolling only ever moves down towards the end, so a
 * move up that does not land at the end is the reader, whether by finger, fling or screen reader.
 *
 * Invariants: while held, only touching nothing for RETURN_MS, reaching the end or release() moves the
 * transcript; at most one timer runs, and none after dispose().
 */
export const RETURN_MS = 15000;

type Schedule = (callback: () => void, ms: number) => () => void;
const timer: Schedule = (callback, ms) => { const id = setTimeout(callback, ms); return () => clearTimeout(id); };

/** The parts of a scroll event read here. */
export interface ScrollPosition { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } }

/** Whether the reader is effectively at the newest line. */
export function isFollowing({ contentOffset, contentSize, layoutMeasurement }: ScrollPosition, tolerance: number): boolean {
    return contentSize.height - contentOffset.y - layoutMeasurement.height <= tolerance;
}

export class FollowLatest {
    private held = false;
    /** Something new arrived while held. */
    private missed = false;
    private offset = 0;
    /** Set while the reader's place is still being kept; null once they have left it alone long enough. */
    private cancel: (() => void) | null = null;

    constructor(private toEnd: () => void, private tolerance: number, private schedule: Schedule = timer) {}

    scrolled(position: ScrollPosition): void {
        const up = position.contentOffset.y < this.offset;
        this.offset = position.contentOffset.y;
        if (isFollowing(position, this.tolerance)) this.follow();
        else if (up || this.held) { this.held = true; this.touched(); }
    }

    /** A finger on the transcript, scrolling or not: they are still reading here. */
    touched(): void {
        if (!this.held) return;
        this.cancel?.();
        this.cancel = this.schedule(() => { this.cancel = null; if (this.missed) this.release(); }, RETURN_MS);
    }

    /** The transcript changed length. */
    changed(): void {
        if (this.held && this.cancel) this.missed = true;
        else this.release();
    }

    /** Go to the newest line now, whatever the reader was looking at. */
    release(): void { this.follow(); this.toEnd(); }

    dispose(): void { this.cancel?.(); this.cancel = null; }

    private follow(): void { this.held = false; this.missed = false; this.dispose(); }
}
