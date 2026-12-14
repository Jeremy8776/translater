import { OfflineSpeechService } from './offlineSpeechService';
import { PreferencesService } from './preferencesService';
import { preference } from '../config/voiceChoice';
import { languageCode } from '../config/languages';

/**
 * Speaks a line Face to face asked for by touch: a tapped sentence again, or a quick request.
 * Through the phone speaker, since both people sit at the table, and never when the speaker switch is off:
 * then the words stay on screen, the same rule the conversation itself follows.
 *
 * shortcut: plays straight away rather than waiting for a gap in the room as conversation lines do; a tap
 * is deliberate, so talking over someone is the presser's choice. Route through the session's quiet gate
 * if that proves wrong at a real table.
 */
export async function speakOnTable(text: string, language: string, speakerAllowed: boolean): Promise<void> {
    if (!speakerAllowed || !text.trim() || !OfflineSpeechService.available()) return;
    try {
        const [chosen, cloud] = await Promise.all([PreferencesService.getChosenVoices(), PreferencesService.getCloudVoices()]);
        await OfflineSpeechService.speak(text, language, 'speaker', 1, preference(chosen, languageCode(language).toLowerCase(), undefined, cloud), cloud);
    } catch { /* the line is still on screen */ }
}
