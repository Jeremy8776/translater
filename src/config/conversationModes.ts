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
    /**
     * Speaker mode: the longest a ready line waits for the wearer's next breath before playing anyway; 0 plays at
     * once. In a live S24 run (14/12/2026) talking straight through, the phone spoke over the wearer, an 8 s
     * stretch of their speech decoded as 4 characters, and lines queued 13 s behind. Waiting for a 0.3 s breath
     * keeps the phone near instant and off the wearer's voice; the limit keeps a monologue moving.
     */
    breathWaitMs: number;
    /**
     * Speaker mode: how long the room must stay quiet after the voice detector's 0.3 s before a line plays.
     * 0.3 s alone is shorter than a pause between sentences: the phone spoke in it and masked the next
     * sentence (S24, 15/12/2026). 0 plays at the first quiet.
     */
    settleMs: number;
}

/** Speaker mode's longest wait for a breath, the limit quietGate.ts used in a room. */
export const BREATH_WAIT_MS = 4000;

/** Speaker mode's settle: with the detector's 0.3 s, about 1 s of silence before the phone speaks. */
export const SETTLE_MS = 700;

/** Speaker mode's microphone: hold to talk, or open mic (hands-free, the first language heard locks the direction). */
export type SpeakerInput = 'hold' | 'open';

export function modePlan(view: ConversationView, selfLanguage: string, otherLanguage: string, speakerInput: SpeakerInput = 'hold'): ModePlan {
    const codes = (languages: string[]) => languages.map(speechCode).filter(Boolean).join(',');
    if (view === 'listen') {
        // Headphones cannot mask the room for the microphone, so waiting for a gap would only delay the wearer.
        return { direction: 'in', recogniser: speechCode(otherLanguage), expected: codes([otherLanguage]), voices: [selfLanguage], yieldsToRoom: false, holdToSpeak: false, speakerAlways: false, breathWaitMs: 0, settleMs: 0 };
    }
    if (view === 'speaker') {
        // The point is to speak as the wearer talks, so a ready line plays at the wearer's next breath, not
        // after the room has gone quiet. Holding to talk, each press may be in either language and its first phrase fixes its
        // direction; with an open mic, the first phrase fixes it for the conversation. Either way the opposite
        // language (the phone's own playback) is dropped.
        return { direction: 'out', recogniser: '', expected: codes([selfLanguage, otherLanguage]), voices: [selfLanguage, otherLanguage], yieldsToRoom: false, holdToSpeak: speakerInput === 'hold', speakerAlways: true, breathWaitMs: BREATH_WAIT_MS, settleMs: SETTLE_MS };
    }
    return { direction: 'both', recogniser: '', expected: codes([selfLanguage, otherLanguage]), voices: [selfLanguage, otherLanguage], yieldsToRoom: true, holdToSpeak: false, speakerAlways: false, breathWaitMs: 0, settleMs: 0 };
}
