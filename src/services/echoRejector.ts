import { joinSegments, segment } from './textSegments';

/** Strip case and punctuation from one unit so recognition formatting cannot defeat the comparison. */
function normaliseUnit(unit: string): string {
    return unit.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

interface PlayedOutput { tokens: string[]; text: string; started: number; at: number; ended: boolean }

const HAN = /[一-鿿]/;
/** Echo cannot begin after playback stops, beyond the room's reverberation. */
const ECHO_TAIL_MS = 300;

/**
 * A clause that is a piece of what the phone was playing when the clause began. Rolling recognition commits
 * clause by clause, so the echo of one long translation arrives in pieces the whole-utterance comparison
 * never matches (S24, 14 September 2026: 在开车早餐的限制全额签字提出意 while the phone said
 * 这种茶很好。我早上在开车。早餐的限制。). Chinese counts characters inside runs of two or more found in the
 * playback; English counts words of three or more letters. Half the clause, and at least three characters
 * or two words, must match. Speech that starts after playback ends is never judged here, so an answer that
 * repeats the question's words is not removed by this rule.
 */
function playbackFragment(heard: string[], entry: PlayedOutput, heardFrom: number): boolean {
    if (heardFrom < entry.started - 200) return false;
    if (entry.ended && heardFrom > entry.at + ECHO_TAIL_MS) return false;
    if (heard.length > entry.tokens.length) return false;
    const playedHan = entry.tokens.filter(token => HAN.test(token)).join('');
    const playedWords = new Set(entry.tokens.filter(token => !HAN.test(token) && token.length >= 3));
    let total = 0;
    let characters = 0;
    let words = 0;
    heard.forEach((token, index) => {
        if (HAN.test(token)) {
            total++;
            const before = index > 0 && HAN.test(heard[index - 1]) && playedHan.includes(heard[index - 1] + token);
            const after = index + 1 < heard.length && HAN.test(heard[index + 1]) && playedHan.includes(token + heard[index + 1]);
            if (before || after) characters++;
        } else if (token.length >= 3) {
            total++;
            if (playedWords.has(token)) words++;
        }
    });
    return total > 0 && (characters + words) / total >= 0.5 && (characters >= 3 || words >= 2);
}

/**
 * Strip case and punctuation, then segment. Segmenting matters as much as stripping: whitespace
 * splitting turns a whole Chinese utterance into one token, so a partially recognised echo shares
 * nothing with what we spoke and slips through.
 */
function normalise(text: string): string[] {
    return segment(text).map(normaliseUnit).filter(Boolean);
}

/** Overlap against the shorter side, so a partially recognised echo still scores highly. */
function overlap(left: string[], right: string[]): { matched: number; ratio: number } {
    const shorter = left.length <= right.length ? left : right;
    const longer = shorter === left ? right : left;
    if (!shorter.length) return { matched: 0, ratio: 0 };
    const pool = [...longer];
    let matched = 0;
    for (const token of shorter) {
        const index = pool.indexOf(token);
        if (index !== -1) { pool.splice(index, 1); matched++; }
    }
    return { matched, ratio: matched / shorter.length };
}

/**
 * The final layer of feedback defence. Hardware echo cancellation is device-dependent, so any
 * transcript closely matching something we spoke within the window is treated as our own voice.
 *
 * At a table the phone's playback often merges with a real speaker in one recognised phrase
 * ("I DID A BRAISED ME TODAY … I LOVE DUMPLINGS DID YOUR MOM MAKE THEM BY HAND"). Rejecting the
 * whole phrase would discard the person; strip() removes only the stretch that matches our output.
 */
export class EchoRejector {
    /** started: when playback began; at: when it began, or when it ended once it has. */
    private recent: PlayedOutput[] = [];

    /** A short window: beyond it, repetition is far more likely to be genuine speech. */
    constructor(private windowMs = 8000, private threshold = 0.7) {}

    /** Number of retained entries. Present so tests can prove pruning happens. */
    get size(): number { return this.recent.length; }

    /**
     * Record output when playback begins, and again with phase 'end' when it finishes, so echo is judged
     * against when the phone was actually sounding.
     */
    remember(text: string, at: number, phase: 'start' | 'end' = 'start'): void {
        const tokens = normalise(text);
        if (!tokens.length) return;
        if (phase === 'end') {
            for (let index = this.recent.length - 1; index >= 0; index--) {
                const entry = this.recent[index];
                if (!entry.ended && entry.text === text) { entry.at = at; entry.ended = true; return; }
            }
        }
        this.recent.push({ tokens, text, started: at, at, ended: phase === 'end' });
    }

    /** Output that was never played (speaker switched off, test input) cannot echo. */
    forget(text: string): void {
        for (let index = this.recent.length - 1; index >= 0; index--) {
            if (!this.recent[index].ended && this.recent[index].text === text) { this.recent.splice(index, 1); return; }
        }
    }

    /** True when this transcript is most likely entirely our own output coming back. */
    shouldReject(text: string, at: number): boolean {
        return this.strip(text, at) === '';
    }

    /**
     * The transcript with any stretch matching recent output removed; '' when nothing of the speaker
     * remains. Matching ignores punctuation, but the returned text keeps it: a phrase with no echo is
     * returned unchanged, because "？" and "！" matter to translation.
     */
    strip(text: string, at: number, heardFrom?: number): string {
        this.recent = this.recent.filter(entry => at - entry.at <= this.windowMs);
        let units = segment(text);
        if (!units.some(unit => normaliseUnit(unit))) return text.trim() ? text : '';
        if (heardFrom !== undefined) {
            const heard = normalise(text);
            if (this.recent.some(entry => playbackFragment(heard, entry, heardFrom))) return '';
        }
        let changed = false;
        for (const entry of this.recent) {
            // Token positions map back to units, so removing a matched stretch keeps surrounding punctuation.
            const positions = units.map((unit, index) => (normaliseUnit(unit) ? index : -1)).filter(index => index >= 0);
            if (!positions.length) break;
            const tokens = positions.map(index => normaliseUnit(units[index]));
            const spoken = entry.tokens;
            // One-word utterances are too easy to match by chance, so demand equality.
            if (Math.min(spoken.length, tokens.length) < 2) {
                if (spoken.join(' ') === tokens.join(' ')) return '';
                continue;
            }
            if (overlap(spoken, tokens).ratio >= this.threshold && tokens.length <= spoken.length * 1.3) return '';
            if (tokens.length <= spoken.length) continue;
            // A longer transcript: find the window that best matches what we spoke and cut it out.
            let best: { start: number; length: number; matched: number } | null = null;
            const shortest = Math.max(2, Math.ceil(spoken.length * this.threshold));
            const longest = Math.min(tokens.length, Math.floor(spoken.length * 1.3));
            for (let length = shortest; length <= longest; length++) {
                for (let start = 0; start + length <= tokens.length; start++) {
                    const score = overlap(spoken, tokens.slice(start, start + length));
                    const enough = score.matched >= Math.ceil(spoken.length * this.threshold);
                    if (enough && (!best || score.matched > best.matched)) best = { start, length, matched: score.matched };
                }
            }
            if (best) {
                const first = positions[best.start];
                const last = positions[best.start + best.length - 1];
                units = [...units.slice(0, first), ...units.slice(last + 1)];
                changed = true;
            }
        }
        if (!changed) return text;
        return units.some(unit => normaliseUnit(unit)) ? joinSegments(units) : '';
    }
}
