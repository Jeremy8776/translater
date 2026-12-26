import { joinSegments, segment } from './textSegments';

/**
 * Keeps the phone's own spoken reply out of Listen. While a reply plays on the phone speaker the microphone
 * hears it, in the very language Listen is listening for, so untreated it comes back as a family member's line.
 *
 * What was measured on S24 recordings (docs/FLUID_INTERPRETATION.md, "Replying inside Listen"): the echo
 * canceller does not remove the playback, it garbles it into different Chinese that no text check can match.
 * Left alone, the playback is recognised almost word for word. So a reply is not given to the canceller, and
 * its words are removed here instead, by comparing with what the phone was told to say.
 *
 * Rules, for a phrase whose audio overlaps a reply (outside that, nothing is touched):
 * - half or more of it is the reply's words, in order: it is the echo, and is dropped;
 * - otherwise runs of the reply's words are cut out, which leaves a person who spoke over it;
 * - fewer than MIN_LEFT units left is dropped. Short echoes are misheard as other short words (对 as 嗯是), and
 *   no text check can tell those from a person. The cost is real: a short 好 or 谢谢 said over a reply is lost.
 *
 * Invariants: judged by when the audio was heard, never by when its decode arrived; nothing here plays or stops audio.
 */

/** Room reverberation, and playback the clock cannot place exactly. */
const TAIL_MS = 500;
/** Chinese characters, or words, that must remain for a phrase over a reply to count as a person. */
export const MIN_LEFT = 4;
/** Share of a phrase that must be the reply's words for the whole phrase to be the echo. */
const ECHO_SHARE = 0.5;
/** A matching run this long is cut from a longer phrase; shorter ones happen by chance (我们, 今天). */
const CUT_RUN = 3;
/** Replies are kept this long after they end, for a decode that arrives late. */
const KEEP_MS = 30000;

interface Reply { units: string[]; from: number; to: number | null }

const plain = (unit: string) => unit.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Length of the longest common subsequence: words in the same order, with gaps where one was misheard. */
function inOrder(left: string[], right: string[]): number {
    let row = new Array<number>(right.length + 1).fill(0);
    for (const unit of left) {
        const next = [0];
        for (let index = 0; index < right.length; index++) next.push(unit === right[index] ? row[index] + 1 : Math.max(row[index + 1], next[index]));
        row = next;
    }
    return row[right.length];
}

/** Which heard units sit in a run of at least CUT_RUN found in the reply. */
function matchingRuns(heard: string[], said: string[]): boolean[] {
    const cut = heard.map(() => false);
    for (let start = 0; start < heard.length; start++) {
        let longest = 0;
        for (let at = 0; at < said.length; at++) {
            let length = 0;
            while (start + length < heard.length && at + length < said.length && heard[start + length] === said[at + length]) length++;
            longest = Math.max(longest, length);
        }
        if (longest >= CUT_RUN) for (let index = start; index < start + longest; index++) cut[index] = true;
    }
    return cut;
}

export class ReplyEcho {
    private replies: Reply[] = [];

    /** A reply is about to play. Returns the function to call when it has stopped, or was never played. */
    begin(text: string, at: number): (at: number, played: boolean) => void {
        const reply: Reply = { units: segment(text).map(plain).filter(Boolean), from: at, to: null };
        this.replies = [...this.replies.filter(old => old.to === null || at - old.to < KEEP_MS), reply];
        return (ended, played) => {
            if (played) reply.to = ended;
            else this.replies = this.replies.filter(item => item !== reply);
        };
    }

    /** Whether a reply is sounding, or its room tail is; live captions stay blank meanwhile. */
    sounding(at: number): boolean { return this.replies.some(reply => reply.to === null || at <= reply.to + TAIL_MS); }

    /**
     * Whether a phrase is mostly what was playing over it: half its words or more, in order, and CUT_RUN at least, so a
     * short answer that happens to use a word of the line is never one. For the headphones' own sound in their microphone.
     */
    repeats(text: string, span: { from: number; to: number }): boolean {
        const heard = segment(text).map(plain).filter(Boolean);
        return this.over(span).some(reply => {
            const same = inOrder(heard, reply.units);
            return same >= CUT_RUN && same / heard.length >= ECHO_SHARE;
        });
    }

    private over(span: { from: number; to: number }): Reply[] {
        return this.replies.filter(reply => span.to >= reply.from && (reply.to === null || span.from <= reply.to + TAIL_MS));
    }

    /** What a person said in this phrase: unchanged away from a reply, '' when it was only the phone. */
    clean(text: string, span: { from: number; to: number }): string {
        const over = this.over(span);
        if (!over.length) return text;
        let units = segment(text);
        for (const reply of over) {
            // Positions map words back to units, so punctuation stays with the words that remain.
            const positions = units.flatMap((unit, index) => (plain(unit) ? [index] : []));
            const heard = positions.map(index => plain(units[index]));
            if (!heard.length || inOrder(heard, reply.units) / heard.length >= ECHO_SHARE) return '';
            const cut = matchingRuns(heard, reply.units);
            const removed = new Set(positions.filter((_, index) => cut[index]));
            units = units.filter((_, index) => !removed.has(index));
        }
        return units.filter(unit => plain(unit)).length >= MIN_LEFT ? joinSegments(units) : '';
    }
}
