import type { ConversationEntry } from './conversationSession';
import { OfflineSpeechService } from './offlineSpeechService';
import { PreferencesService } from './preferencesService';
import { Gender, preference } from '../config/voiceChoice';
import { languageCode } from '../config/languages';

/**
 * Tapping a line in Listen or Face to face says its translation again, during a conversation or after it.
 *
 * A line goes where it went the first time. Listen's lines are for the wearer's headphones and the wearer's
 * replies for the phone speaker; Face to face follows its speaker switch. The one difference is Listen after
 * it has stopped: nothing is being heard, so without headphones the phone speaker says the line rather than
 * a tap doing nothing.
 *
 * shortcut: plays straight away rather than waiting for a gap in the room as conversation lines do; a tap
 * is deliberate, so talking over someone is the presser's choice. Route through the session's quiet gate
 * if that proves wrong at a real table.
 *
 * Invariants: what a running conversation says again is remembered by whoever removes the phone's own voice
 * (aloud()), so a replay never comes back as a new line; a line already being said again ignores further taps.
 */
export type Output = 'earbuds' | 'earbuds-private' | 'speaker' | 'reply';

/** The running conversation's part that knows what the phone is saying. Resolves false when nothing was played. */
export interface Aloud { aloud(text: string, play: () => Promise<boolean>): Promise<boolean> }

export interface ReplayContext {
    listen: boolean; selfLanguage: string; speakerAllowed: boolean;
    /** Null when no conversation is running. */
    running: { session: Aloud | null; replies: Aloud | null } | null;
}

type Play = (text: string, language: string, output: Output, gender?: Gender) => Promise<string | null>;

/** Listen only ever hears the other language, so a line in the wearer's own is a reply they gave through the phone. */
export function isReply(entry: ConversationEntry, selfLanguage: string): boolean {
    return entry.from === selfLanguage && entry.isSelf === true;
}

/** Whether a line has a translation to say. */
export function replayable(entry: ConversationEntry): boolean {
    return entry.status === 'complete' && !!entry.translated.trim();
}

/** Where a tapped line is said; null keeps it on screen. */
export function replayOutput(entry: ConversationEntry, { listen, selfLanguage, speakerAllowed, running }: ReplayContext): Output | null {
    if (listen) return isReply(entry, selfLanguage) ? 'reply' : running ? 'earbuds-private' : 'earbuds';
    if (entry.to === selfLanguage) return speakerAllowed ? 'earbuds' : 'earbuds-private';
    return speakerAllowed ? 'speaker' : null;
}

/** Say something asked for by touch, in the voice chosen in Settings. Resolves with the output Android used. */
export async function sayNow(text: string, language: string, output: Output, gender?: Gender): Promise<string | null> {
    if (!text.trim() || !OfflineSpeechService.available()) return null;
    const [chosen, cloud] = await Promise.all([PreferencesService.getChosenVoices(), PreferencesService.getCloudVoices()]);
    return OfflineSpeechService.speak(text, language, output, 1, preference(chosen, languageCode(language).toLowerCase(), gender, cloud), cloud);
}

export class LineReplay {
    private playing = new Set<string>();

    constructor(private play: Play = sayNow) {}

    /** Say a line again. Resolves with why it was not heard, for the screen, or ''. */
    async again(entry: ConversationEntry, context: ReplayContext): Promise<string> {
        const output = replayOutput(entry, context);
        if (!output || !replayable(entry) || this.playing.has(entry.id)) return '';
        const sound = async () => await this.play(entry.translated, entry.to, output, entry.voiceGender) !== 'no headphones';
        const listener = output === 'reply' ? context.running?.replies : context.running?.session;
        this.playing.add(entry.id);
        try {
            const heard = listener ? await listener.aloud(entry.translated, sound) : await sound();
            // Face to face shows an error in place of End and the speaker switch, and the words are still there to read.
            return heard || !context.listen ? '' : 'Connect headphones to hear a line again while listening.';
        } catch (error) {
            return !context.listen ? '' : error instanceof Error ? error.message : 'Audio could not play.';
        } finally { this.playing.delete(entry.id); }
    }
}
