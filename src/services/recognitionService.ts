import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import { ensureMicrophonePermission, ensureNotificationPermission } from './permissionService';
import type { HeardReply } from './replyTurns';
import { DEFAULT_MICROPHONE_PROCESSING, isMicrophoneProcessing, MicrophoneProcessing } from '../config/microphone';

/**
 * live: a streaming partial for captions only, because a sentence model will supply the committed text.
 * spokenFrom/spokenTo: when a sentence's audio was heard, in wall-clock ms, so echo is judged by audio time.
 */
export interface RecognitionText {
    text: string; isFinal: boolean; at: number; live?: boolean; embedding?: number[]; segmentId?: number;
    spokenFrom?: number; spokenTo?: number;
    /** Median voice pitch of a sentence-model clause and how many frames were voiced, for a matching voice. */
    voicePitchHz?: number; voicedFrames?: number;
}
export interface SpeakerEvidence { segmentId: number; embedding: number[]; }
export interface RecognitionMetrics {
    audioSeconds: number; elapsedSeconds: number; realTimeFactor: number | null;
    firstPartialSinceCaptureMs: number | null; peakProcessPssMb: number;
    loadMs: number; verificationMs: number; thermalStatus: number | null;
    input?: string; phoneMicrophone?: boolean;
    /** Digital gain applied before recognition, the tracked room noise, and the speech level, in dBFS terms. */
    inputGainDb?: number; noiseFloorDb?: number; inputDb?: number;
}
/**
 * What native reports about an open reply. tap: the headphones were tapped; finish: they closed their microphone
 * link, which is how a tap arrives while it is open; longest: the native time limit of one held with a
 * finger. A tapped one stays open: speaking: the wearer has begun; spoken: they have paused, so the last of what they said
 * is on its way; quiet: it was not them, or nothing has been said for a while; deaf and hearing: the phone has begun, or stopped,
 * talking over the phone's own microphone, which hears nothing meanwhile. headphones, phone and lost: which microphone hears the reply, and why it is not the headphones.
 */
export type ReplyAction = 'tap' | 'finish' | 'speaking' | 'spoken' | 'quiet' | 'deaf' | 'hearing' | 'longest' | 'headphones' | 'phone' | 'lost';
export interface RecognitionCallbacks {
    text: (value: RecognitionText) => void;
    /** Arrives after the matching final so voice clustering never delays translation. */
    speaker?: (value: SpeakerEvidence) => void;
    metrics: (value: RecognitionMetrics) => void;
    /** Someone in the room started or stopped talking, from the sentence recogniser's voice detector. */
    activity?: (speaking: boolean) => void;
    /** The wearer's reply button was let go and its words are ready; see prepareReply. */
    reply?: (value: HeardReply) => void;
    /** What the wearer said before a pause that may be the end of their reply. */
    replyDraft?: (text: string) => void;
    replyControl?: (action: ReplyAction) => void;
    end: (error?: string) => void;
    /** Stop was pressed on the listening notification; the owner of the session stops it. */
    stopRequested?: () => void;
    /** Durations of the steps before and inside native start, for the timing log. Never text. */
    report?: (message: string) => void;
}
let nextSession = 0;

/** One diagnostic owns permission and native events; old sessions cannot update a new run. */
export class RecognitionService {
    private generation = 0;
    private subscriptions: { remove: () => void }[] = [];

    /** A feature boundary: browsers and older installed APKs keep the existing translator. */
    static available(): boolean { return Platform.OS === 'android' && !!NativeModules.SherpaRecognizer?.start; }

    /** Presence is separate from integrity verification, which runs before every model load. */
    async ready(): Promise<boolean> {
        return RecognitionService.available() && NativeModules.SherpaRecognizer.ready();
    }

    /** Whether the optional sentence-accuracy pack is installed; false on builds without it. */
    async sentenceReady(): Promise<boolean> {
        return RecognitionService.available() && typeof NativeModules.SherpaRecognizer.sentenceReady === 'function'
            && Boolean(await NativeModules.SherpaRecognizer.sentenceReady());
    }

    /** Whether the Chinese listening pack (FireRedASR2) is installed; Listen falls back to SenseVoice without it. */
    async listenReady(): Promise<boolean> {
        return RecognitionService.available() && typeof NativeModules.SherpaRecognizer.listenReady === 'function'
            && Boolean(await NativeModules.SherpaRecognizer.listenReady());
    }

    /** Whether the optional voiceprint pack can label repeating voices. */
    async speakerReady(): Promise<boolean> {
        return RecognitionService.available() && typeof NativeModules.SherpaRecognizer.speakerReady === 'function'
            && Boolean(await NativeModules.SherpaRecognizer.speakerReady());
    }

    /** Validate native model loading independently of microphone permission or speech. */
    async checkModel(): Promise<RecognitionMetrics> {
        if (!RecognitionService.available()) throw new Error('Install the updated Android build to check the model.');
        return NativeModules.SherpaRecognizer.checkModel();
    }

    /** No microphone opens after a cancelled permission prompt or a closed settings panel. */
    /** `seconds` bounds a diagnostic run at up to ten minutes; 0 runs until stopped, for a conversation. */
    /** `record` saves the capture on the phone for the replay bench; it is off unless the user opted in. */
    /** `listen` is a recogniser language such as "zh" to hear one language only; empty for two-way conversation. */
    /** `languages` is the conversation's languages as recogniser codes, such as "en,ja", so their sentences are never dropped as off-pair. */
    async start(seconds: number, callbacks: RecognitionCallbacks, processing: MicrophoneProcessing = DEFAULT_MICROPHONE_PROCESSING, record = false, listen = '', languages = ''): Promise<boolean> {
        const chosen = isMicrophoneProcessing(processing) ? processing : DEFAULT_MICROPHONE_PROCESSING;
        // A cold start on the S24 spent 2.4 s between asking and native start; each step is timed to say where.
        const asked = Date.now();
        const stopping = this.stop();
        const generation = this.generation;
        await stopping;
        const stopped = Date.now();
        if (generation !== this.generation) return false;
        if (!RecognitionService.available()) throw new Error('Install the updated Android build to test local recognition.');
        if (!Number.isInteger(seconds) || seconds < 0 || seconds > 600) throw new Error('Choose a test of up to ten minutes.');
        const granted = await ensureMicrophonePermission();
        if (generation !== this.generation) return false;
        if (!granted) throw new Error('Allow microphone access to test local recognition.');
        const allowed = Date.now();
        // Only a conversation (0) listens in the background, so only it has a notification to show.
        if (seconds === 0 && RecognitionService.backgroundCapable()) {
            await ensureNotificationPermission();
            if (generation !== this.generation) return false;
        }
        const notified = Date.now();
        const sessionId = `recognition-${++nextSession}`;
        const bridge = NativeModules.SherpaRecognizer;
        const events = new NativeEventEmitter(bridge);
        const current = (value: { sessionId: string }) => generation === this.generation && value.sessionId === sessionId;
        this.subscriptions = [
            events.addListener('recognitionText', value => { if (current(value)) callbacks.text(value); }),
            events.addListener('recognitionSpeaker', value => { if (current(value)) callbacks.speaker?.(value); }),
            events.addListener('recognitionMetrics', value => { if (current(value)) callbacks.metrics(value); }),
            events.addListener('recognitionActivity', value => { if (current(value)) callbacks.activity?.(Boolean(value.speaking)); }),
            events.addListener('recognitionReply', value => { if (current(value)) callbacks.reply?.(value); }),
            events.addListener('recognitionReplyDraft', value => { if (current(value)) callbacks.replyDraft?.(value.text); }),
            events.addListener('recognitionReplyControl', value => { if (current(value)) callbacks.replyControl?.(value.action); }),
            events.addListener('recognitionStopped', value => { if (current(value)) { void this.stop(); callbacks.end(); } }),
            events.addListener('recognitionStopRequested', value => { if (current(value)) callbacks.stopRequested?.(); }),
            events.addListener('recognitionError', value => { if (current(value)) { void this.stop(); callbacks.end(value.error); } }),
        ];
        try {
            const started = await bridge.start(sessionId, seconds, chosen, record === true, listen, languages);
            if (generation !== this.generation) return false;
            callbacks.report?.(`recognition start: stopping the earlier run ${stopped - asked} ms, microphone permission ${allowed - stopped} ms, notification permission ${notified - allowed} ms, native start ${Date.now() - notified} ms`);
            if (!started) await this.stop();
            return Boolean(started);
        } catch (error) {
            if (generation !== this.generation) return false;
            await this.stop();
            throw error;
        }
    }

    /** Add a line to the opted-in replay recording; a no-op when not recording or on older builds. */
    async recordEvent(type: string, value: string): Promise<void> {
        if (RecognitionService.available() && typeof NativeModules.SherpaRecognizer.recordEvent === 'function') {
            await NativeModules.SherpaRecognizer.recordEvent(type, value);
        }
    }

    /**
     * Load the sentence recogniser before Start is pressed, as the translator is loaded when the screen
     * opens. It was 3.8 s of every start on the S24. Never throws: without it, Start loads the model itself.
     */
    static async warm(listen: string): Promise<void> {
        if (!RecognitionService.available() || typeof NativeModules.SherpaRecognizer.warm !== 'function') return;
        try { await NativeModules.SherpaRecognizer.warm(listen); } catch { /* Start loads it instead. */ }
    }

    /** Whether this build can keep a conversation listening with the app not in front; false on older APKs. */
    static backgroundCapable(): boolean {
        return RecognitionService.available() && typeof NativeModules.SherpaRecognizer.backgroundCapture === 'function';
    }

    /** Whether the running capture is really held in the background; Android can refuse, so ask rather than assume. */
    async holdsBackground(): Promise<boolean> {
        if (!RecognitionService.backgroundCapable()) return false;
        try { return Boolean(await NativeModules.SherpaRecognizer.backgroundCapture()); } catch { return false; }
    }

    /** Whether this build can hear the wearer's replies while it listens to the room; false on older APKs. */
    static replyCapable(): boolean {
        return RecognitionService.available() && typeof NativeModules.SherpaRecognizer.prepareReply === 'function';
    }

    /** The language replies are spoken in for the next start, as a recogniser code, or '' for no replies. */
    async prepareReply(language: string): Promise<void> {
        if (RecognitionService.replyCapable()) await NativeModules.SherpaRecognizer.prepareReply(language);
    }

    /**
     * The reply button went down or came up. False when nothing is running that can hear a reply. A release resolves
     * once the headphones can play again, since a Bluetooth microphone stops their playback while it is open.
     */
    async holdReply(down: boolean): Promise<boolean> {
        return RecognitionService.replyCapable() && Boolean(await NativeModules.SherpaRecognizer.holdReply(down));
    }

    /** Cancel pending startup as well as active capture, removing observers before native stop. */
    async stop(): Promise<void> {
        this.generation++;
        this.subscriptions.forEach(subscription => subscription.remove());
        this.subscriptions = [];
        if (RecognitionService.available()) await NativeModules.SherpaRecognizer.stop();
    }
}
