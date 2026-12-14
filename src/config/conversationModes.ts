import { speechCode } from './languages';

/**
 * What each conversation mode hears, translates and plays. Pure, so the hook stays one code path and the
 * choices can be tested without a phone.
 *
 * - Listen: the other person, into the wearer's headphones. Never the phone speaker.
 * - Face to face: both ways, the phone between two people.
 * - Speaker: the opposite of Listen. The wearer's own speech, aloud through the phone speaker in the other
 *   language of the pair. Speaking while the wearer still talks makes the phone hear its own voice (on
 *   14/12/2026 the S24 re-translated its echo: 44 translations for 14 lines), so the first language heard
 *   fixes the direction and the opposite language is dropped.
 */
export type ConversationView = 'listen' | 'face' | 'speaker';

export interface ModePlan {
    /** 'in' translates only the other language to the wearer's, 'out' only the wearer's to the other, 'both' each way. */
    direction: 'in' | 'out' | 'both';
    /**
     * A recogniser language to hear one language only, or '' to detect the language of each sentence.
     * Speaker mode detects rather than fixing one language: it hears the wearer in either, and the phone's own
     * playback comes back in the opposite language, which the session drops.
     */
    recogniser: string;
    /** Recogniser codes the native side always keeps, such as "en,zh". */
    expected: string;
    /** Languages whose voices are loaded before the first line. */
    voices: string[];
    /** Whether audio waits for a gap in the room before it plays. */
    waitsForGap: boolean;
    /** Whether the phone speaker is always allowed, whatever the Face to face switch says. */
    speakerAlways: boolean;
}

export function modePlan(view: ConversationView, selfLanguage: string, otherLanguage: string): ModePlan {
    const codes = (languages: string[]) => languages.map(speechCode).filter(Boolean).join(',');
    if (view === 'listen') {
        // Headphones cannot mask the room for the microphone, so waiting for a gap would only delay the wearer.
        return { direction: 'in', recogniser: speechCode(otherLanguage), expected: codes([otherLanguage]), voices: [selfLanguage], waitsForGap: false, speakerAlways: false };
    }
    if (view === 'speaker') {
        // The point is to speak as the wearer talks, so lines play at each pause without waiting for the room
        // to go quiet; the wearer is usually the one still talking. The wearer may speak either language: the
        // first sentence fixes the direction and the session drops the opposite language (see lockRuns).
        return { direction: 'out', recogniser: '', expected: codes([selfLanguage, otherLanguage]), voices: [selfLanguage, otherLanguage], waitsForGap: false, speakerAlways: true };
    }
    return { direction: 'both', recogniser: '', expected: codes([selfLanguage, otherLanguage]), voices: [selfLanguage, otherLanguage], waitsForGap: true, speakerAlways: false };
}
