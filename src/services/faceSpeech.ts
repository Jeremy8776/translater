import { sayNow } from './lineReplay';

/**
 * Speaks a quick request (Say again, Slower) in Face to face. Tapped lines go through lineReplay.ts.
 * Through the phone speaker, since both people sit at the table, and never when the speaker switch is off:
 * then the words stay on screen, the same rule the conversation itself follows.
 */
export async function speakOnTable(text: string, language: string, speakerAllowed: boolean): Promise<void> {
    if (!speakerAllowed) return;
    try { await sayNow(text, language, 'speaker'); } catch { /* the line is still on screen */ }
}
