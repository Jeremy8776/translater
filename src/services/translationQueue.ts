/** Serial work with cancellation: completed utterances must never overwrite each other. */
export class TranslationQueue<T> {
    private pendingItems: T[] = [];
    private active = false;
    private cancelled = false;
    constructor(private work: (item: T) => Promise<void>, private onError: (error: unknown) => void) {}

    /** Preserve every final utterance in arrival order. */
    enqueue(item: T): void {
        if (this.cancelled) return;
        this.pendingItems.push(item);
        void this.drain();
    }

    /** Pending count, so callers can surface a backlog instead of hiding it. */
    get pending(): number { return this.pendingItems.length; }

    /** Callers also invalidate the already-running request. */
    cancel(): void { this.cancelled = true; this.pendingItems = []; }

    /** Isolate failures so one rejection cannot stall the session. */
    private async drain(): Promise<void> {
        if (this.active || this.cancelled) return;
        this.active = true;
        try {
            while (this.pendingItems.length && !this.cancelled) {
                const item = this.pendingItems.shift()!;
                try { await this.work(item); } catch (error) { this.onError(error); }
            }
        } finally { this.active = false; }
    }
}

