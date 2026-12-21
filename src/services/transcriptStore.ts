import { File, Paths } from 'expo-file-system';
import type { ConversationEntry } from './conversationSession';

/**
 * Keeps the last conversation's transcript on the phone, so it can be read after Stop, after a mode
 * switch and after the app is killed.
 *
 * The transcript used to live only in React state. It is now one JSON file in the app's private
 * documents folder. It is conversation text, so it never leaves the device, there is only ever one
 * (a new conversation in another mode or language pair replaces it), and Clear conversation deletes it.
 *
 * Invariants:
 * - Nothing read back is trusted. A file that does not parse, or an entry with a missing field, is
 *   dropped rather than shown.
 * - A kept entry gets a new id. Live ids come from a counter that restarts with each session and a
 *   clock that restarts with the phone, so a kept id could otherwise collide with a new phrase and
 *   be overwritten on screen.
 * - A line that was still translating when the app died can never finish, so it is kept as failed.
 * - Writing never blocks or breaks a conversation: writes are delayed, the latest snapshot wins, and
 *   a failed write is reported once as a count, never as text.
 * - The file is replaced through a second file, so a kill mid-write leaves one whole copy.
 */

/** A transcript belongs to the mode and language pair it was heard in, and is only shown there. */
/**
 * Files from builds that had Speaker mode (removed 21/12/2026) also carry speaker: true with listen: false. The mark is
 * ignored, so a conversation kept there opens in Face to face rather than being lost.
 */
export interface TranscriptScope { listen: boolean; selfLanguage: string; otherLanguage: string; }
export interface SavedTranscript extends TranscriptScope { savedAt: number; entries: ConversationEntry[]; }

/** The storage boundary: candidates newest first on read, so a damaged file falls back to its spare. */
export interface TranscriptFiles {
    read(): Promise<string[]>;
    write(text: string): Promise<void>;
    remove(): Promise<void>;
}

const VERSION = 1;
// shortcut: only the newest 1000 lines are kept, hours of dinner at a line every few seconds.
// Upgrade to an append-only log if a whole day ever needs to be kept.
export const MAX_KEPT = 1000;
const STATUSES = ['pending', 'complete', 'failed'];
const CONFIDENCES = ['learning', 'stable', 'unresolved'];

export function serialiseTranscript(saved: SavedTranscript): string {
    return JSON.stringify({ version: VERSION, ...saved, entries: saved.entries.slice(-MAX_KEPT) });
}

function text(value: unknown): value is string { return typeof value === 'string'; }

/** One stored entry, or null when any field the screen relies on is missing or of the wrong type. */
function parseEntry(value: unknown, id: string): ConversationEntry | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Record<string, unknown>;
    if (!text(raw.original) || !text(raw.translated) || !text(raw.from) || !text(raw.to)) return null;
    if (!text(raw.status) || !STATUSES.includes(raw.status)) return null;
    if (!raw.original) return null;
    return {
        id,
        original: raw.original,
        translated: raw.translated,
        isSelf: typeof raw.isSelf === 'boolean' ? raw.isSelf : null,
        from: raw.from,
        to: raw.to,
        directedBy: raw.directedBy === 'speaker' ? 'speaker' : 'language',
        ...(text(raw.speakerId) ? { speakerId: raw.speakerId } : {}),
        ...(text(raw.speakerConfidence) && CONFIDENCES.includes(raw.speakerConfidence)
            ? { speakerConfidence: raw.speakerConfidence as ConversationEntry['speakerConfidence'] } : {}),
        ...(raw.voiceGender === 'male' || raw.voiceGender === 'female' ? { voiceGender: raw.voiceGender } : {}),
        status: raw.status === 'complete' ? 'complete' : 'failed',
    };
}

/** Validate before trusting anything read back from storage; null when it is not a transcript. */
export function parseTranscript(stored: string): SavedTranscript | null {
    try {
        const value = JSON.parse(stored) as Record<string, unknown> | null;
        if (!value || value.version !== VERSION || !Array.isArray(value.entries)) return null;
        if (typeof value.listen !== 'boolean' || !text(value.selfLanguage) || !text(value.otherLanguage)) return null;
        const savedAt = typeof value.savedAt === 'number' && Number.isFinite(value.savedAt) ? value.savedAt : 0;
        const entries = value.entries
            .map((entry, index) => parseEntry(entry, `kept-${savedAt}-${index}`))
            .filter((entry): entry is ConversationEntry => entry !== null);
        return { listen: value.listen, selfLanguage: value.selfLanguage, otherLanguage: value.otherLanguage, savedAt, entries };
    } catch {
        return null;
    }
}

function sameScope(a: TranscriptScope, b: TranscriptScope): boolean {
    return a.listen === b.listen && a.selfLanguage === b.selfLanguage && a.otherLanguage === b.otherLanguage;
}

interface KeeperOptions {
    /** How long a change waits for the next one before it is written. */
    delayMs?: number;
    now?: () => number;
    schedule?: (callback: () => void, ms: number) => () => void;
    /** Counts and durations only, never transcript text. */
    report?: (message: string) => void;
}

const defaultSchedule = (callback: () => void, ms: number) => { const timer = setTimeout(callback, ms); return () => clearTimeout(timer); };

/** Owns when the transcript is written: delayed, latest wins, one write at a time. */
export class TranscriptKeeper {
    private pending: { scope: TranscriptScope; entries: ConversationEntry[] } | null = null;
    private cancel: (() => void) | null = null;
    private writing: Promise<void> = Promise.resolve();
    /** The array handed to the screen by restore; seeing it again is not a change worth writing. */
    private restored: ConversationEntry[] | null = null;
    private failures = 0;

    constructor(private files: TranscriptFiles, private options: KeeperOptions = {}) {}

    /** The kept transcript for this mode and language pair, or nothing. Never throws. */
    async restore(scope: TranscriptScope): Promise<ConversationEntry[]> {
        try {
            for (const candidate of await this.files.read()) {
                const saved = parseTranscript(candidate);
                if (!saved) continue;
                if (!sameScope(saved, scope) || !saved.entries.length) return [];
                this.restored = saved.entries;
                return saved.entries;
            }
        } catch { /* An unreadable store is an empty one. */ }
        return [];
    }

    /** The transcript changed. An empty one is ignored: only clear() removes what is kept. */
    update(scope: TranscriptScope, entries: ConversationEntry[]): void {
        if (!entries.length || entries === this.restored) return;
        this.pending = { scope: { ...scope }, entries };
        if (this.cancel) return;
        this.cancel = (this.options.schedule ?? defaultSchedule)(() => { this.cancel = null; void this.write(); }, this.options.delayMs ?? 1000);
    }

    /** Write now what is waiting, for Stop and for the app leaving the foreground. */
    flush(): Promise<void> {
        this.cancel?.();
        this.cancel = null;
        return this.write();
    }

    /** Forget the kept conversation, including a write that has not happened yet. */
    clear(): Promise<void> {
        this.cancel?.();
        this.cancel = null;
        this.pending = null;
        this.restored = null;
        this.writing = this.writing.then(() => this.files.remove()).catch(() => this.failed());
        return this.writing;
    }

    private write(): Promise<void> {
        this.writing = this.writing.then(async () => {
            const next = this.pending;
            if (!next) return;
            this.pending = null;
            const savedAt = (this.options.now ?? Date.now)();
            await this.files.write(serialiseTranscript({ ...next.scope, savedAt, entries: next.entries }));
        }).catch(() => this.failed());
        return this.writing;
    }

    private failed(): void {
        // Said once: a full disk would otherwise repeat this at every line of a dinner.
        if (++this.failures === 1) this.options.report?.('transcript could not be saved; it stays on screen only');
    }
}

const NAME = 'last-conversation.json';

/** The real store: one file in the app's private documents folder, replaced through a spare. */
export function transcriptFiles(): TranscriptFiles {
    const main = () => new File(Paths.document, NAME);
    const spare = () => new File(Paths.document, `${NAME}.part`);
    return {
        async read() {
            const found: string[] = [];
            for (const file of [main(), spare()]) {
                try { if (file.exists) found.push(await file.text()); } catch { /* Try the other copy. */ }
            }
            return found;
        },
        async write(content) {
            const next = spare();
            if (next.exists) next.delete();
            next.create();
            next.write(content);
            const current = main();
            // Between these two lines only the spare exists, which read() falls back to.
            if (current.exists) current.delete();
            next.move(current);
        },
        async remove() {
            for (const file of [main(), spare()]) if (file.exists) file.delete();
        },
    };
}
