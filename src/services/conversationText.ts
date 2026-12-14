import type { ConversationEntry } from './conversationSession';
import type { LiveLine } from './liveCaption';

/**
 * What each reader sees of the conversation, kept free of React so it can be tested.
 * A reader's own words are shown as said; the other person's are shown translated, with the words as
 * spoken beneath in the speaker's language.
 */

/** An entry as a reader of one language sees it: their own words as said, everyone else's translated. */
export function textIn(entry: ConversationEntry, language: string): { text: string; own: boolean } {
    if (entry.from === language) return { text: entry.original, own: true };
    if (entry.status === 'complete') return { text: entry.translated, own: false };
    return { text: entry.status === 'failed' ? '' : '…', own: false };
}

/** The other person's words still being spoken, as recognised in their own language; shown beneath the translation. */
export function formingOriginal(live: LiveLine[], readerLanguage: string): string {
    return live.filter(line => line.from !== readerLanguage).map(line => line.text).filter(Boolean).join(' ');
}

/**
 * The other person's words still being spoken, translated for this reader, with a trailing ellipsis so it
 * reads as unfinished; "…" alone until the live translation arrives, and nothing while the reader speaks.
 */
export function forming(live: LiveLine[], readerLanguage: string): string {
    const runs = live.filter(line => line.from !== readerLanguage);
    if (!runs.length) return '';
    const translated = runs.map(line => line.translated).filter(Boolean).join(' ');
    return translated ? `${translated} …` : '…';
}
