import type { ConversationEntry } from './conversationSession';
import type { LiveLine } from './liveCaption';
import { forming, formingOriginal } from './conversationText';

/**
 * What Face to face shows, kept free of React so it can be tested.
 *
 * Each half reads like subtitles, not a chat log: one sentence now, large, and the one before it small
 * for context. Across a table nobody scrolls back, and a log of earlier lines crowded the sentence that
 * mattered into a corner of a half screen on the S24.
 *
 * Sides are named for the reader: 'self' is the wearer's half (near, upright), 'other' the far half.
 */
export type Side = 'self' | 'other';

export interface Subtitle {
    /** The sentence to read now: the other person's words translated, or what they are saying as it forms. */
    current: string;
    /** True while `current` is still being spoken or translated, so it is drawn as unfinished. */
    live: boolean;
    /** The sentence before, small and dim, so a reply can be read against what prompted it. */
    previous: string;
    /** The entry behind `current` when it is a finished line, so a tap can show and replay it. */
    entry: ConversationEntry | null;
}

/** The subtitle for a reader of `language`: only what the other person said, translated. */
export function subtitle(entries: ConversationEntry[], live: LiveLine[], language: string): Subtitle {
    const theirs = entries.filter(entry => entry.from !== language);
    const done = theirs.filter(entry => entry.status === 'complete' && entry.translated);
    const last = done[done.length - 1] ?? null;
    if (formingOriginal(live, language)) return { current: forming(live, language), live: true, previous: last?.translated ?? '', entry: null };
    // A finished sentence still translating: the last one moves up so the new one has the large line.
    if (theirs.some(entry => entry.status === 'pending')) return { current: '…', live: true, previous: last?.translated ?? '', entry: null };
    return { current: last?.translated ?? '', live: false, previous: done[done.length - 2]?.translated ?? '', entry: last };
}

/** Whose words are arriving now, from the language of the live text; null while nobody is mid-sentence. */
export function speakingSide(live: LiveLine[], selfLanguage: string, otherLanguage: string): Side | null {
    const speaking = live.filter(line => line.text);
    if (speaking.some(line => line.from === otherLanguage)) return 'other';
    if (speaking.some(line => line.from === selfLanguage)) return 'self';
    return null;
}

/**
 * Whose turn it is to read: the listener of whoever speaks now, else the reader of the last finished line.
 * That half grows, so each person can tell it is their turn without anyone saying so.
 */
export function readingSide(entries: ConversationEntry[], live: LiveLine[], selfLanguage: string, otherLanguage: string): Side | null {
    const speaking = speakingSide(live, selfLanguage, otherLanguage);
    if (speaking) return speaking === 'self' ? 'other' : 'self';
    for (let index = entries.length - 1; index >= 0; index--) {
        const entry = entries[index];
        if (entry.status === 'failed') continue;
        if (entry.to === selfLanguage) return 'self';
        if (entry.to === otherLanguage) return 'other';
    }
    return null;
}

/** Flex for each half: the reading half takes about 60% of the space, or both share it evenly. */
export function halfWeights(reading: Side | null): Record<Side, number> {
    if (reading === 'self') return { self: 3, other: 2 };
    if (reading === 'other') return { self: 2, other: 3 };
    return { self: 1, other: 1 };
}
