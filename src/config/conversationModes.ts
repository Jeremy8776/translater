import { speechCode } from './languages';

/**
 * What each conversation mode hears, translates and plays. Pure, so the hook stays one code path and the
 * choices can be tested without a phone.
 *
 * - Listen: the other person, into the wearer's headphones. Only the wearer's own held reply uses the phone speaker.
 * - Face to face: both ways, the phone between two people.
 */
export type ConversationView = 'listen' | 'face';

export interface ModePlan {
    /** 'in' translates only the other language to the wearer's, 'both' each way. */
    direction: 'in' | 'both';
    /** A recogniser language to hear one language only, or '' to detect the language of each sentence. */
    recogniser: string;
    /** Recogniser codes the native side always keeps, such as "en,zh". */
    expected: string;
    /** Languages whose voices are loaded before the first line. */
    voices: string[];
    /**
     * Whether audio gives way to people in the room (Face to face): a line ready while someone talks waits for a
     * gap, and someone talking over a line stops it. See services/roomYield.ts.
     */
    yieldsToRoom: boolean;
    /** The recogniser code the wearer's held replies are heard in, or '' where there is no reply button. */
    reply: string;
}

export function modePlan(view: ConversationView, selfLanguage: string, otherLanguage: string): ModePlan {
    const codes = (languages: string[]) => languages.map(speechCode).filter(Boolean).join(',');
    if (view === 'listen') {
        // Headphones cannot mask the room for the microphone, so waiting for a gap would only delay the wearer.
        return { direction: 'in', recogniser: speechCode(otherLanguage), expected: codes([otherLanguage]), voices: [selfLanguage], yieldsToRoom: false, reply: speechCode(selfLanguage) };
    }
    return { direction: 'both', recogniser: '', expected: codes([selfLanguage, otherLanguage]), voices: [selfLanguage, otherLanguage], yieldsToRoom: true, reply: '' };
}
