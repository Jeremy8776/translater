import { resolveDirection, splitByLanguage } from './languageDetection';
import { cleanRecognized } from './textSegments';

export interface LiveLine { text: string; translated: string; from: string; to: string; }
type Translate = (text: string, from: string, to: string) => Promise<string>;

/**
 * On-screen translation of speech that is still being recognised.
 *
 * Latest wins: while one translation runs, newer text replaces anything waiting, so the caption
 * follows the speaker instead of queueing stale requests. Each language run is translated in
 * its own direction. Nothing here is spoken; speech still waits for a committed phrase, since
 * spoken words cannot be taken back. The session supplies only the offline engine, so live
 * partials never reach a network provider.
 */
export class LiveCaption {
    private generation = 0;
    private running = false;
    private waiting: string | null = null;

    constructor(
        private translate: Translate,
        private languages: { self: string; other: string },
        private onUpdate: (lines: LiveLine[]) => void,
    ) {}

    update(text: string): void {
        const cleaned = cleanRecognized(text);
        if (!cleaned) return;
        this.waiting = cleaned;
        if (!this.running) void this.drain();
    }

    /** A committed phrase or a stopped session replaces the live line; in-flight results are dropped. */
    clear(): void {
        this.generation++;
        this.waiting = null;
        this.onUpdate([]);
    }

    private async drain(): Promise<void> {
        this.running = true;
        try {
            while (this.waiting !== null) {
                const text = this.waiting;
                const generation = this.generation;
                this.waiting = null;
                const { self, other } = this.languages;
                const lines = await Promise.all(splitByLanguage(text, [self, other]).map(async run => {
                    const { from, to } = resolveDirection(run.text, self, other, null);
                    let translated = '';
                    try { translated = await this.translate(run.text, from, to); } catch { /* the original still shows */ }
                    return { text: run.text, translated, from, to };
                }));
                if (generation === this.generation) this.onUpdate(lines);
            }
        } finally { this.running = false; }
    }
}
