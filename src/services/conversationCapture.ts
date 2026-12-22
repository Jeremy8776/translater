import type { RecognitionCallbacks } from './recognitionService';

interface Capture { start(seconds: number, callbacks: RecognitionCallbacks): Promise<boolean>; stop(): Promise<void>; }
interface Session {
    observe(value: Parameters<RecognitionCallbacks['text']>[0], embedding?: number[]): void;
    observeSpeaker?(segmentId: number, embedding: number[]): void;
    stop(): void;
}
interface Options {
    capture: Capture;
    createSession: () => Promise<Session>;
    stopOutput: () => Promise<void>;
    onListening: (value: boolean) => void;
    onStarting?: (value: boolean) => void;
    onError: (message: string) => void;
    onMetrics: RecognitionCallbacks['metrics'];
    /** Every hypothesis from the current run, so the screen can show what is being heard before a phrase commits. */
    onHypothesis?: RecognitionCallbacks['text'];
    /** Whether someone in the room is talking, so playback can wait for a gap. */
    onActivity?: (speaking: boolean) => void;
    /** The wearer's reply, recognised apart from the room; never passed to the session as something heard. */
    onReply?: RecognitionCallbacks['reply'];
    onReplyDraft?: RecognitionCallbacks['replyDraft'];
    /** Headphone taps, reply time limits, and the microphone a reply is heard by. */
    onReplyControl?: RecognitionCallbacks['replyControl'];
    /**
     * Hold the display on while a session is wanted. Where capture is foreground-only, a display
     * timeout would end listening during any long silence; see ScreenAwake.
     */
    keepAwake?: (awake: boolean) => void;
    /**
     * One timing line per start: how long pressing Start took to reach listening, split into preparing the
     * session and opening recognition. Durations only. A renewal is not a start, so it reports its own
     * line with a running count, and a conversation that ends says how long it listened and how often
     * capture was renewed: the endurance run reads both.
     */
    report?: (message: string) => void;
    now?: () => number;
}

/** One conversation survives capture renewal, while Stop invalidates every pending start. */
export class ConversationCapture {
    private generation = 0;
    private run = 0;
    private wanted = false;
    private session: Session | null = null;
    private stopping = Promise.resolve();
    /** When this conversation began listening, and how often its native run ended and was reopened. */
    private listeningSince: number | null = null;
    private renewals = 0;

    constructor(private options: Options) {}

    /** Whether a conversation is wanted: starting or listening. */
    get active(): boolean { return this.wanted; }

    /** Prepare translation before opening a microphone; duplicate starts join the active intent. */
    async start(): Promise<void> {
        if (this.wanted) return;
        this.wanted = true;
        // Held from the intent, not from the first word: model loading sits in between, and on the
        // S24 that is long enough for the display to time out before capture ever opens.
        this.options.keepAwake?.(true);
        this.options.onStarting?.(true);
        const token = ++this.generation;
        const now = this.options.now ?? Date.now;
        const asked = now();
        this.renewals = 0;
        this.listeningSince = null;
        try {
            await this.stopping;
            if (!this.current(token)) return;
            const session = await this.options.createSession();
            if (!this.current(token)) { session.stop(); return; }
            this.session = session;
            const prepared = now();
            await this.capture(token, session, () => {
                const listening = now();
                this.listeningSince = listening;
                this.options.report?.(`start to listening ${listening - asked} ms: prepare ${prepared - asked} ms, recognition ${listening - prepared} ms`);
            });
        } catch (error) { await this.fail(token, error); }
    }

    /** Quiesce both stages before a replacement session can open capture. */
    stop(): Promise<void> {
        this.wanted = false;
        this.generation++;
        this.run++;
        this.session?.stop();
        this.session = null;
        if (this.listeningSince !== null) {
            const seconds = Math.round(((this.options.now ?? Date.now)() - this.listeningSince) / 1000);
            this.options.report?.(`conversation ended after ${seconds} s of listening, capture renewed ${this.renewals} times`);
            this.listeningSince = null;
        }
        this.options.onListening(false);
        this.options.onStarting?.(false);
        // Released on every ending, including a failed renewal, which routes through here.
        this.options.keepAwake?.(false);
        this.stopping = Promise.allSettled([this.options.capture.stop(), this.options.stopOutput()]).then(() => undefined);
        return this.stopping;
    }

    /**
     * Open capture, renewing it if the native run ever ends, without discarding translation,
     * phrase IDs, or echo history. A conversation asks for an unbounded run (0): a bounded one
     * reloaded every model at each renewal, which deafened the phone for seconds at a fixed
     * cadence, and nothing stopped a fresh run from opening again anyway.
     */
    private async capture(token: number, session: Session, onFirstListening?: () => void): Promise<void> {
        const run = ++this.run;
        const current = () => this.current(token) && run === this.run;
        try {
            const started = await this.options.capture.start(0, {
                text: value => { if (current()) { this.options.onHypothesis?.(value); session.observe(value, value.embedding); } },
                speaker: value => { if (current()) session.observeSpeaker?.(value.segmentId, value.embedding); },
                metrics: value => { if (current()) this.options.onMetrics(value); },
                activity: speaking => { if (current()) this.options.onActivity?.(speaking); },
                reply: value => { if (current()) this.options.onReply?.(value); },
                replyDraft: text => { if (current()) this.options.onReplyDraft?.(text); },
                replyControl: action => { if (current()) this.options.onReplyControl?.(action); },
                // Stop on the listening notification ends the whole conversation, exactly like Stop on screen.
                stopRequested: () => { if (current()) void this.stop(); },
                report: message => { if (current()) this.options.report?.(message); },
                end: error => {
                    if (!current()) return;
                    if (error) void this.fail(token, new Error(error));
                    else {
                        // Each renewal reloads the models, and the phone hears nothing meanwhile.
                        this.options.report?.(`capture ended and was renewed, ${++this.renewals} so far`);
                        void this.capture(token, session);
                    }
                },
            });
            if (!current()) return;
            if (!started) throw new Error('Local recognition did not start. Please retry.');
            this.options.onListening(true);
            this.options.onStarting?.(false);
            onFirstListening?.();
        } catch (error) { if (current()) await this.fail(token, error); }
    }

    private current(token: number): boolean { return this.wanted && token === this.generation; }

    /** Renewal failures are handled just like initial failures, never as unhandled promises. */
    private async fail(token: number, error: unknown): Promise<void> {
        if (!this.current(token)) return;
        this.options.onError(error instanceof Error ? error.message : 'Conversation stopped. Please retry.');
        await this.stop();
    }
}
