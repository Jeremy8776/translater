/** 'reply' is the wearer answering inside Listen: the phone speaker, whatever headphones are connected. */
export type Destination = 'earbuds' | 'speaker' | 'reply';
export interface SpeechJob {
    id: string;
    text: string;
    /** Catalogue identifier or provider code for the voice to use. */
    language: string;
    destination: Destination;
    /** Speech rate for this utterance; 1 is the voice's normal pace. Set by the queue from its backlog. */
    rate?: number;
    /** The speaker's voice gender, which picks a matching voice; undefined keeps the default voice. */
    gender?: 'male' | 'female';
}
export interface OutputOptions {
    /** Depth at which the interface must show the listener that playback is behind. */
    maxDepth: number;
    onBacklog: (depth: number) => void;
    onError?: (error: Error) => void;
    /**
     * Hand over the next utterance while one is still being spoken, so its voice is made in time to follow without a
     * gap; the native side plays them in turn. Whatever comes after that waits here, where it can still merge.
     */
    ahead?: boolean;
    /** The fastest pace, when not MAX_RATE. */
    maxRate?: number;
}

/**
 * An unidentified voice must never be broadcast from the phone speaker, so anything that
 * is not confidently the wearer is treated as the other party and goes to the earbuds.
 */
export function destinationFor(isSelf: boolean | null): Destination {
    return isSelf === true ? 'speaker' : 'earbuds';
}

/** Pace while nothing is waiting: conversation runs slightly faster than a voice's reading pace. */
export const BASE_RATE = 1.1;
export const MAX_RATE = 1.5;

/** Faster as translations stack up behind the one being spoken, up to MAX_RATE. */
export function speechRate(waiting: number): number {
    return Math.min(MAX_RATE, BASE_RATE + 0.1 * Math.max(0, waiting));
}

/** speaking counts phrases handed over, running the utterances they became; last is the newest of those. */
interface Lane { waiting: SpeechJob[]; speaking: number; running: number; last?: SpeechJob }

const sameVoice = (one: SpeechJob, other: SpeechJob) => one.language === other.language && one.gender === other.gender;

/**
 * Serialises synthesis per listener so two translations never overlap in one ear, and reports a
 * backlog rather than discarding speech. Dropping or summarising a phrase would hide from the listener
 * that they missed something, which is worse than being late.
 *
 * One lane per destination. The wearer's headphones and the phone speaker are heard by different
 * people, so they play at the same time. A single shared line made them take turns: in S24 speaker
 * trials (14 September 2026) the playback languages strictly alternated, so nothing ever merged, and
 * the phone talked through 70 to 76% of each conversation with translations 10 to 19 s behind. The
 * native side still makes two lanes take turns when both land on the phone speaker (no headphones).
 *
 * Keeping up without dropping: queued translations in one lane for the same voice are spoken as one
 * utterance, and the pace rises with that lane's backlog.
 */
export class OutputQueue {
    private lanes = new Map<Destination, Lane>();
    private cancelled = false;

    constructor(private speak: (job: SpeechJob) => Promise<unknown>, private options: OutputOptions) {}

    /** Current number of phrases waiting or in flight, across every lane. */
    get depth(): number {
        let total = 0;
        this.lanes.forEach(lane => { total += lane.waiting.length + lane.speaking; });
        return total;
    }

    /** An ended queue refuses new jobs; callers can retain a refused phrase for retry. */
    enqueue(job: SpeechJob): boolean {
        if (this.cancelled) return false;
        let lane = this.lanes.get(job.destination);
        if (!lane) { lane = { waiting: [], speaking: 0, running: 0 }; this.lanes.set(job.destination, lane); }
        lane.waiting.push(job);
        this.reportBacklog();
        this.drain(lane);
        return true;
    }

    /** Explicit user action only, such as ending the session. */
    cancel(): void {
        this.cancelled = true;
        this.lanes.forEach(lane => { lane.waiting = []; lane.speaking = 0; });
        this.options.onBacklog(0);
    }

    private drain(lane: Lane): void {
        while (lane.waiting.length && !this.cancelled) {
            const first = lane.waiting[0];
            // Two voices can come from two engines, and the quicker one would speak first.
            if (lane.running && !(this.options.ahead && lane.running < 2 && sameVoice(first, lane.last!))) return;
            const merged = [lane.waiting.shift()!];
            // Only lines in the same voice merge, so one utterance never changes voice midway.
            while (lane.waiting.length && sameVoice(lane.waiting[0], first)) merged.push(lane.waiting.shift()!);
            const behind = lane.speaking + merged.length - 1 + lane.waiting.length;
            void this.say(lane, {
                ...first,
                text: merged.map(item => item.text.trim()).filter(Boolean).join(' '),
                rate: Math.min(this.options.maxRate ?? MAX_RATE, speechRate(behind)),
            }, merged.length);
        }
    }

    private async say(lane: Lane, job: SpeechJob, phrases: number): Promise<void> {
        lane.speaking += phrases;
        lane.running++;
        lane.last = job;
        try {
            await this.speak(job);
        } catch (error) {
            if (!this.cancelled) this.options.onError?.(error instanceof Error ? error : new Error(String(error)));
        } finally {
            lane.speaking = Math.max(0, lane.speaking - phrases);
            lane.running--;
            if (!this.cancelled) this.reportBacklog();
            this.drain(lane);
        }
    }

    /** Report recovery too, so a UI warning cannot remain stuck after the queue drains. */
    private reportBacklog(): void {
        const depth = this.depth;
        this.options.onBacklog(depth > this.options.maxDepth ? depth : 0);
    }
}
