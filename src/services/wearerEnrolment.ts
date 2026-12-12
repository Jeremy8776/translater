import type { RecognitionCallbacks } from './recognitionService';
import { buildVoiceprint, Voiceprint } from './speakerVerification';
import type { MicrophoneProcessing } from '../config/microphone';

/** Sentences averaged into the wearer's voiceprint. One is a guess; four showed agreement or the lack of it. */
export const ENROLMENT_SENTENCES = 4;
/** Long enough to read four sentences slowly; a bounded run, so it can never be left listening. */
export const ENROLMENT_SECONDS = 60;

interface Recogniser {
    start(seconds: number, callbacks: RecognitionCallbacks, processing?: MicrophoneProcessing, record?: boolean, listen?: string): Promise<boolean>;
    stop(): Promise<void>;
}
interface Options {
    processing?: MicrophoneProcessing;
    /** Sentences heard so far, for the screen. */
    onProgress?: (heard: number) => void;
    now?: () => number;
    sentences?: number;
    /** Cancel: recognition stops and the promise rejects with CANCELLED, which is not an error to show. */
    signal?: AbortSignal;
}

export const CANCELLED = 'Cancelled.';

/**
 * Teach the app the wearer's voice, through the same microphone, recogniser and voice model a
 * conversation uses. The voiceprints compared later were made the same way, so enrolment and
 * matching cannot drift apart, and no audio or text is kept: only the vectors are read.
 *
 * Invariants: recognition is always stopped before this settles, whatever happens; nothing is
 * recorded; and a run that ends short rejects rather than building a profile from too little,
 * because a weak profile matches the wrong person.
 */
export function enrolWearer(recogniser: Recogniser, options: Options = {}): Promise<Voiceprint> {
    const wanted = options.sentences ?? ENROLMENT_SENTENCES;
    const now = options.now ?? Date.now;
    return new Promise((resolve, reject) => {
        const samples: number[][] = [];
        let settled = false;
        const finish = (settle: () => void) => {
            if (settled) return;
            settled = true;
            void recogniser.stop().then(settle, settle);
        };
        const short = () => new Error(`Only ${samples.length} of ${wanted} sentences were heard. Read them aloud, a little louder, and try again.`);
        options.signal?.addEventListener('abort', () => finish(() => reject(new Error(CANCELLED))));
        recogniser.start(ENROLMENT_SECONDS, {
            text: () => undefined,
            metrics: () => undefined,
            speaker: value => {
                if (settled || !value.embedding?.length) return;
                samples.push(value.embedding);
                options.onProgress?.(samples.length);
                if (samples.length < wanted) return;
                finish(() => { try { resolve(buildVoiceprint(samples, now())); } catch (error) { reject(error); } });
            },
            end: error => finish(() => reject(error ? new Error(error) : short())),
        }, options.processing, false, '').then(started => {
            if (!started) finish(() => reject(new Error('Listening did not start. Please retry.')));
        }, error => finish(() => reject(error)));
    });
}
