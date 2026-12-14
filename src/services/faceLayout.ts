import type { ConversationEntry } from './conversationSession';
import type { LiveLine } from './liveCaption';
import { forming } from './conversationText';

/**
 * What Face to face shows, kept free of React so it can be tested.
 *
 * Each half is one caption thread read from the reader's edge: the newest line nearest them, older lines
 * further away and fading. The other person's words arrive translated and large; the reader's own words
 * sit in the same thread, small and to one side, as the phone heard them. One thread in order replaced a
 * subtitle plus a separate row of your own words, which made the reader look in two places.
 *
 * Sides are named for the reader: 'self' is the wearer's half (near, upright), 'other' the far half.
 */
export type Side = 'self' | 'other';

export interface Caption {
    /** Stable across renders so the thread can animate lines in rather than redraw them. */
    key: string;
    text: string;
    /** The reader's own words, as heard; otherwise the other person's, translated. */
    mine: boolean;
    /** Still being spoken or translated, so it is drawn as unfinished. */
    live: boolean;
    /** The finished entry behind a line of theirs, so a tap can show the original and replay it. */
    entry: ConversationEntry | null;
}

/** How many lines a half keeps. Older lines have faded to nothing by then, and nobody scrolls across a table. */
export const THREAD_LINES = 6;

/** The thread for a reader of `language`, oldest first, newest last. */
export function captionThread(entries: ConversationEntry[], live: LiveLine[], language: string, limit = THREAD_LINES): Caption[] {
    const lines: Caption[] = [];
    for (const entry of entries) {
        if (entry.status === 'failed') continue;
        if (entry.from === language) {
            if (entry.original) lines.push({ key: entry.id, text: entry.original, mine: true, live: false, entry: null });
        } else {
            const done = entry.status === 'complete' && !!entry.translated;
            lines.push({ key: entry.id, text: done ? entry.translated : '…', mine: false, live: !done, entry: done ? entry : null });
        }
    }
    const mine = live.filter(line => line.from === language).map(line => line.text).filter(Boolean).join(' ');
    if (mine) lines.push({ key: 'live-mine', text: mine, mine: true, live: true, entry: null });
    const theirs = live.some(line => line.from !== language && line.text) ? forming(live, language) : '';
    if (theirs) lines.push({ key: 'live-theirs', text: theirs, mine: false, live: true, entry: null });
    return lines.slice(-limit);
}

/** How strongly a line shows by its distance from the newest: the newest is full, older ones fade away. */
export function captionOpacity(age: number): number {
    return Math.max(0.2, 1 - age * 0.22);
}

/**
 * The other person's last finished line, when it is the newest thing in the thread: the moment to ask them
 * to say it again or more slowly. Null once anyone speaks again.
 */
export function askable(thread: Caption[]): ConversationEntry | null {
    const last = thread[thread.length - 1];
    return last && !last.mine && !last.live ? last.entry : null;
}

/** Whose words are arriving now, from the language of the live text; null while nobody is mid-sentence. */
export function speakingSide(live: LiveLine[], selfLanguage: string, otherLanguage: string): Side | null {
    const speaking = live.filter(line => line.text);
    if (speaking.some(line => line.from === otherLanguage)) return 'other';
    if (speaking.some(line => line.from === selfLanguage)) return 'self';
    return null;
}
