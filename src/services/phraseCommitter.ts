import { commonSegmentPrefix, joinSegments, segment } from './textSegments';

export interface Hypothesis { text: string; isFinal: boolean; at: number; live?: boolean; segmentId?: number; spokenFrom?: number; spokenTo?: number; voicePitchHz?: number; voicedFrames?: number; }
export interface CommittedPhrase { id: string; text: string; at: number; }
export interface CommitPolicy {
    /** How long a unit must persist unchanged before it is safe to speak. */
    stabilityMs: number;
    /**
     * Fragments shorter than this are held back so playback is not choppy. A unit is a
     * word in spaced scripts and a single character in Chinese and Japanese, so this
     * threshold is not directly comparable across languages.
     */
    minUnits: number;
}

/** Compare on whole units so a partial word is never spoken as if it were complete. */
export function commonWordPrefix(left: string, right: string): string {
    return joinSegments(commonSegmentPrefix(segment(left), segment(right)));
}

/**
 * Speaking a translation cannot be taken back, so only text that has stopped changing is
 * released. Each word position remembers when recognition last changed it; a word becomes
 * speakable once that sighting is older than the stability window. Tracking per word
 * rather than per prefix matters, because otherwise every new word at the end of an
 * utterance would reset the stability of the settled words in front of it and nothing
 * would ever commit mid-stream.
 */
export class PhraseCommitter {
    private seen: string[] = [];
    private firstSeen: number[] = [];
    private spokenText = '';
    private spokenCount = 0;
    private sequence = 0;

    constructor(private policy: CommitPolicy, private emit: (phrase: CommittedPhrase) => void) {}

    /** Feed one recognition hypothesis. Emits at most one phrase per call. */
    observe(hypothesis: Hypothesis): void {
        if (hypothesis.isFinal) {
            this.release(hypothesis.text, hypothesis.at, true);
            this.reset();
            return;
        }
        this.track(segment(hypothesis.text), hypothesis.at);
        let ready = 0;
        while (ready < this.seen.length && hypothesis.at - this.firstSeen[ready] >= this.policy.stabilityMs) ready++;
        if (ready <= this.spokenCount) return;
        const pending = this.seen.slice(this.spokenCount, ready);
        if (pending.length < this.policy.minUnits) return;
        this.spokenCount = ready;
        this.spokenText = joinSegments(this.seen.slice(0, ready));
        this.publish(joinSegments(pending), hypothesis.at);
    }

    /** Begin a new turn; identical words are legitimate again after this. */
    reset(): void {
        this.seen = [];
        this.firstSeen = [];
        this.spokenText = '';
        this.spokenCount = 0;
    }

    /** A word keeps its original sighting time until recognition actually changes it. */
    private track(incoming: string[], at: number): void {
        for (let index = 0; index < incoming.length; index++) {
            if (index >= this.seen.length || this.seen[index] !== incoming[index]) {
                this.seen[index] = incoming[index];
                this.firstSeen[index] = at;
            }
        }
        this.seen.length = incoming.length;
        this.firstSeen.length = incoming.length;
    }

    /** Emit only the words beyond what was already spoken. A final result always flushes. */
    private release(text: string, at: number, force: boolean): void {
        const spoken = segment(this.spokenText);
        const incoming = segment(text);
        const pending = incoming.slice(commonSegmentPrefix(spoken, incoming).length);
        if (!pending.length) return;
        if (!force && pending.length < this.policy.minUnits) return;
        this.spokenText = text;
        this.publish(joinSegments(pending), at);
    }

    /** Identity survives reset, so phrases from different turns never share an id. */
    private publish(text: string, at: number): void {
        this.emit({ id: `phrase-${++this.sequence}-${at}`, text, at });
    }
}
