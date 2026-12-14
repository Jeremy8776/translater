import { speechCode } from './languages';

/**
 * What each conversation mode hears, translates and plays. Pure, so the hook stays one code path and the
 * choices can be tested without a phone.
 *
 * - Listen: the other person, into the wearer's headphones. Never the phone speaker.
 * - Face to face: both ways, the phone between two people.
 * - Speaker: the opposite of Listen. The wearer holds a button and speaks; the phone says it aloud in the other
 *   language of the pair. Speaking while the wearer still talks makes the phone hear its own voice (on
 *   14/12/2026 the S24 re-translated its echo: 44 translations for 14 lines), so only speech while the button
 *   is held counts, and within a press the first language heard fixes the direction.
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
    /**
     * Whether audio gives way to people in the room (Face to face): a line ready while someone talks is dropped,
     * and someone talking over a line stops it. See services/roomYield.ts.
     */
    yieldsToRoom: boolean;
    /**
     * Speaker mode: the wearer holds a button while speaking. While held the microphone is theirs, so either
     * language is accepted; letting go ends the sentence without waiting for a pause.
     */
    holdToSpeak: boolean;
    /** Whether the phone speaker is always allowed, whatever the Face to face switch says. */
    speakerAlways: boolean;
}

/** Speaker mode's microphone: hold to talk, or open mic (hands-free, the first language heard locks the direction). */
export type SpeakerInput = 'hold' | 'open';

export function modePlan(view: ConversationView, selfLanguage: string, otherLanguage: string, speakerInput: SpeakerInput = 'hold'): ModePlan {
    const codes = (languages: string[]) => languages.map(speechCode).filter(Boolean).join(',');
    if (view === 'listen') {
        // Headphones cannot mask the room for the microphone, so waiting for a gap would only delay the wearer.
        return { direction: 'in', recogniser: speechCode(otherLanguage), expected: codes([otherLanguage]), voices: [selfLanguage], yieldsToRoom: false, holdToSpeak: false, speakerAlways: false };
    }
    if (view === 'speaker') {
        // The point is to speak as the wearer talks, so phrases play as they are ready, without waiting for the
        // room to go quiet. Holding to talk, each press may be in either language and its first phrase fixes its
        // direction; with an open mic, the first phrase fixes it for the conversation. Either way the opposite
        // language (the phone's own playback) is dropped.
        return { direction: 'out', recogniser: '', expected: codes([selfLanguage, otherLanguage]), voices: [selfLanguage, otherLanguage], yieldsToRoom: false, holdToSpeak: speakerInput === 'hold', speakerAlways: true };
    }
    return { direction: 'both', recogniser: '', expected: codes([selfLanguage, otherLanguage]), voices: [selfLanguage, otherLanguage], yieldsToRoom: true, holdToSpeak: false, speakerAlways: false };
}
