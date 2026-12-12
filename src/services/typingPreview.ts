import { languageCode } from '../config/languages';

export interface PreviewLine {
    translated: string;
    /** True once the accurate engine has translated exactly the text in the field. */
    settled: boolean;
}
type Translate = (text: string, from: string, to: string) => Promise<string>;
/** Whatever the platform's setTimeout returns: a number on the phone, an object under Node. */
type Timer = ReturnType<typeof setTimeout> | number;
interface Draft { text: string; from: string; to: string; version: number; }
interface Deps {
    /** ML Kit: quick enough to follow the keys. */
    fast: Translate;
    /** Hy-MT2: 1.6 s or more a line, so it only runs on text that has stopped changing. */
    accurate: Translate;
    onUpdate: (line: PreviewLine | null) => void;
    settleMs?: number;
    setTimer?: (run: () => void, ms: number) => Timer;
    clearTimer?: (timer: Timer) => void;
}

/** How long the text must rest before the accurate engine runs. Shorter costs more model runs and heat. */
export const SETTLE_MS = 700;

/** Languages typed through a Latin-letter input method that composes into another script. */
const COMPOSED = new Set(['ZH', 'JA']);

/**
 * The part of a draft worth translating now. JavaScript cannot see the keyboard's composing state, so for
 * Chinese and Japanese a trailing run of Latin letters is taken as half-composed pinyin or romaji and left out
 * until it becomes characters. Sending still translates the whole message.
 * shortcut: a draft that really ends in Latin ("我喜欢iPhone") previews without that word, upgrade if a
 * native composing flag is ever exposed.
 */
export function previewable(text: string, from: string): string {
    const trimmed = text.trim();
    return COMPOSED.has(languageCode(from)) ? trimmed.replace(/[A-Za-z][A-Za-z' ]*$/, '').trim() : trimmed;
}

const keyOf = (text: string, from: string, to: string) => `${languageCode(from)}>${languageCode(to)}:${text}`;

/**
 * Translation of a message that is still being typed, the same split Listen uses for live captions.
 *
 * Each change is translated by the fast engine, latest wins: while one runs, newer text replaces anything
 * waiting. Once the text has rested for `settleMs` the accurate engine translates it, and that result replaces
 * the fast one only if the text has not changed since. `version` counts changes and `shown` is the version on
 * screen, so a result is applied only when it is newer than what is shown, and nothing arrives after a clear.
 * Nothing here is spoken or added to the transcript; sending does that. `take` hands the settled translation
 * to the send, so a message sent after a pause is not translated twice.
 */
export class TypingPreview {
    private version = 0;
    private shown = 0;
    private current: Draft | null = null;
    private fastRunning = false;
    private fastWaiting: Draft | null = null;
    private slowRunning = false;
    private slowWaiting: Draft | null = null;
    private timer: Timer | null = null;
    private refined: { key: string; result: Promise<string> } | null = null;

    constructor(private deps: Deps) {}

    update(text: string, from: string, to: string): void {
        const shownText = previewable(text, from);
        if (!shownText) { this.clear(); return; }
        const now = this.current;
        if (now && keyOf(now.text, now.from, now.to) === keyOf(shownText, from, to)) return;
        const draft = { text: shownText, from, to, version: ++this.version };
        this.current = draft;
        this.fastWaiting = draft;
        if (!this.fastRunning) void this.drainFast();
        this.cancelTimer();
        this.timer = (this.deps.setTimer ?? setTimeout)(() => {
            this.timer = null;
            this.slowWaiting = draft;
            if (!this.slowRunning) void this.drainSlow();
        }, this.deps.settleMs ?? SETTLE_MS);
    }

    /** An emptied field, a sent message or a changed pair removes the preview; results in flight are dropped. */
    clear(): void {
        this.cancelTimer();
        this.fastWaiting = null;
        this.slowWaiting = null;
        this.refined = null;
        if (!this.current) return;
        this.current = null;
        this.shown = ++this.version;
        this.deps.onUpdate(null);
    }

    /**
     * The accurate translation of exactly this text, finished or still running, or null when there is none.
     * It resolves to '' if the engine failed, and the caller then translates as usual.
     */
    take(text: string, from: string, to: string): Promise<string> | null {
        return this.refined && this.refined.key === keyOf(text.trim(), from, to) ? this.refined.result : null;
    }

    private cancelTimer(): void {
        if (this.timer !== null) (this.deps.clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>)))(this.timer);
        this.timer = null;
    }

    private async drainFast(): Promise<void> {
        this.fastRunning = true;
        try {
            while (this.fastWaiting) {
                const draft = this.fastWaiting;
                this.fastWaiting = null;
                let translated = '';
                try { translated = (await this.deps.fast(draft.text, draft.from, draft.to)).trim(); } catch { /* the accurate pass may still succeed */ }
                // One request at a time, so results arrive in order: older text may show briefly, never after newer.
                if (translated && this.current && draft.version > this.shown) {
                    this.shown = draft.version;
                    this.deps.onUpdate({ translated, settled: false });
                }
            }
        } finally { this.fastRunning = false; }
    }

    private async drainSlow(): Promise<void> {
        this.slowRunning = true;
        try {
            while (this.slowWaiting) {
                const draft = this.slowWaiting;
                this.slowWaiting = null;
                // The text moved on while an earlier run held the model: do not spend a run on it.
                if (draft.version !== this.version) continue;
                const result = this.deps.accurate(draft.text, draft.from, draft.to).then(text => text.trim(), () => '');
                this.refined = { key: keyOf(draft.text, draft.from, draft.to), result };
                const translated = await result;
                if (translated && draft.version === this.version) {
                    this.shown = draft.version;
                    this.deps.onUpdate({ translated, settled: true });
                }
            }
        } finally { this.slowRunning = false; }
    }
}
