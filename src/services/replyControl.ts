import type { ReplyAction } from './recognitionService';

/**
 * The life of a reply inside Listen: open, close, wait for the words, say them, done. The screen button holds it
 * open until it is let go. A headphone tap opens the microphone until another tap, or the button, closes it; what is
 * said in between goes phrase by phrase and at each pause (ReplyRecognizer.java). Kept out of React so the order of
 * native calls and every way a press can end are tested without a phone.
 *
 * What the phone may say meanwhile depends on the microphone. The headphones' hears the wearer over the phone, so
 * replies are said while they talk, and headphone lines go over the call link their microphone needs (PlaybackPath.java). The phone's does not, so everything waits for a pause.
 *
 * JavaScript timers stop while the app is not in front, so when a tapped reply begins and ends comes from native, as
 * 'speaking', 'spoken' and 'quiet'. The time limit here is for the screen button alone.
 *
 * Invariants: a reply stays open whatever happens to the headphones' microphone, because the phone's stands in;
 * playback held by a press is always let go again, by the release, the time limit, reset(), a recogniser
 * that cannot hear replies, or while the microphone is open by a pause, or the replies could never be heard; the button never waits for ever, because an answer that does not come
 * within ANSWER_MS is given up on, visibly.
 */

/** Just under the minute of audio native keeps (ReplyHold.LONGEST), so nothing said is cut without a sign. */
export const LONGEST_PRESS_MS = 58000;
/** A press may wait for the reply model's first load as well as its decode; longer than this means it was lost. */
export const ANSWER_MS = 15000;

export interface ReplyState {
    held: boolean;
    /** Let go, and the words are not back yet. */
    working: boolean;
    /** The words are back, and the phone is translating them or saying them aloud. */
    saying: boolean;
    /** Opened by a headphone tap, so it stays open until the next; no finger is holding the button. */
    tapped: boolean;
    /** Open, but hearing nothing while the phone itself is talking. */
    deaf: boolean;
    /** One short line for the wearer, or ''. */
    note: string;
}

export const RESTING: ReplyState = { held: false, working: false, saying: false, tapped: false, deaf: false, note: '' };

/** The one thing the button shows. The wearer is heard in 'open' and 'held' and in no other; 'waiting' opens again by itself. */
export type ReplyPhase = 'open' | 'waiting' | 'held' | 'working' | 'saying' | 'resting';

export function replyPhase(state: ReplyState): ReplyPhase {
    if (state.held) return !state.tapped ? 'held' : state.deaf ? 'waiting' : 'open';
    return state.working ? 'working' : state.saying ? 'saying' : 'resting';
}

const NOTES = {
    headphones: 'Listening through your headphones.',
    // Whether a tap on them still arrives with their microphone open is theirs to decide; the button always works.
    open: 'Listening through your headphones. Tap here to turn the microphone off.',
    phone: 'Your headphone microphone is not available. Using the phone\'s microphone.',
    lost: 'Headphones disconnected. Using the phone\'s microphone.',
    longest: 'That was the longest reply. Start another to go on.',
};

/**
 * What the phone may not say for now: anything, or music-quality sound in the headphones, whose lines then go over the call link or wait.
 * 'own' carries on like 'none', without lowering the voice for what the room detector hears: it is the phone itself.
 */
export type PlaybackHold = 'all' | 'headphones' | 'own' | 'none';

export interface ReplyDependencies {
    /** Pause what the phone is saying where it is, or let it go on. */
    holdPlayback: (held: PlaybackHold) => Promise<void>;
    /** Resolves false when no running recogniser can hear a reply; a release resolves when playback may go on. */
    holdReply: (down: boolean) => Promise<boolean>;
    onState: (state: ReplyState) => void;
    report?: (message: string) => void;
    schedule?: (callback: () => void, ms: number) => () => void;
}

const timer = (callback: () => void, ms: number) => { const id = setTimeout(callback, ms); return () => clearTimeout(id); };

export class ReplyControl {
    private state = RESTING;
    /** Presses let go and not yet answered; native answers each exactly once, in order. */
    private waiting = 0;
    private press = 0;
    /** The wearer is part way through a reply, so a release that brings no words has lost something. */
    private talking = false;
    /** The phone must be silent for the phone's own microphone: from the press until a pause. */
    private hush = false;
    /** Heard through the headphones' microphone. */
    private worn = false;
    private playback: PlaybackHold = 'none';
    private cancelLimit: (() => void) | null = null;
    private cancelAnswer: (() => void) | null = null;

    constructor(private deps: ReplyDependencies) {}

    get held(): boolean { return this.state.held; }

    /** The button on the screen. Letting go also finishes a reply opened by a tap. */
    hold(down: boolean): void { if (down) this.begin(false); else this.release(''); }

    /** The app is no longer in front, which takes the finger's release with it. A tapped reply needs no finger. */
    leave(): void { if (!this.state.tapped) this.release(''); }

    /** Native reports a tap, a time limit or a change of microphone. */
    act(action: ReplyAction): void {
        if (action === 'tap' && !this.state.held) { this.begin(true); return; }
        if (!this.state.held) return;
        switch (action) {
            // A finger on the button decides when its reply ends, whatever the headphones do.
            case 'tap': case 'finish':
                if (this.state.tapped) this.release('');
                else if (action === 'finish') this.set({ note: NOTES.phone });
                break;
            case 'speaking': case 'spoken': case 'quiet':
                if (this.state.tapped) { this.talking = this.hush = action === 'speaking'; this.settlePlayback(); }
                break;
            case 'deaf': case 'hearing': if (this.state.tapped) this.set({ deaf: action === 'deaf' }); break;
            case 'longest': if (!this.state.tapped) this.release(NOTES.longest); break;
            case 'headphones': case 'phone': case 'lost':
                this.worn = action === 'headphones';
                this.settlePlayback();
                this.set({ note: this.worn && this.state.tapped ? NOTES.open : NOTES[action] });
                break;
        }
    }

    /** Native has decoded a press; heard is false when it held nothing to say. */
    answered(heard: boolean): void {
        if (!this.waiting) return;
        this.waiting--;
        if (!this.waiting) this.clearAnswer();
        this.set({ working: this.waiting > 0, note: heard || !this.talking || this.state.held || this.state.note ? this.state.note : 'Nothing heard. Please say it again.' });
    }

    /** The phone has begun, or finished, turning replies into speech. */
    saying(busy: boolean): void { if (busy !== this.state.saying) this.set({ saying: busy }); }

    /** Listening ended: nothing is held and nothing more will be answered. */
    reset(): void {
        this.press++;
        this.clearLimit();
        this.clearAnswer();
        this.waiting = 0;
        this.quieten('none');
        this.set(RESTING);
    }

    private begin(tapped: boolean): void {
        if (this.state.held) return;
        const press = ++this.press;
        this.talking = !tapped;
        this.set({ held: true, tapped, deaf: false, note: '' });
        // Playback first: a line paused here is not lost, and the phone's microphone is the first to hear them.
        this.worn = false;
        this.hush = true;
        this.settlePlayback();
        if (!tapped) this.cancelLimit = (this.deps.schedule ?? timer)(() => this.release(NOTES.longest), LONGEST_PRESS_MS);
        void this.deps.holdReply(true).catch(() => false).then(able => {
            if (able || press !== this.press) return;
            this.deps.report?.('reply refused: no recogniser is running for it');
            this.reset();
            this.set({ note: 'Not ready to reply yet. Try again in a moment.' });
        });
    }

    private release(note: string): void {
        if (!this.state.held) return;
        this.clearLimit();
        this.waiting++;
        // Playback waits until the headphones can play, however that ends, unless the next reply has already begun.
        const resume = () => { if (!this.state.held) this.quieten('none'); };
        this.deps.holdReply(false).then(resume, () => { this.deps.report?.('reply: a native call failed'); resume(); });
        this.clearAnswer();
        this.cancelAnswer = (this.deps.schedule ?? timer)(() => {
            this.cancelAnswer = null;
            this.waiting = 0;
            this.deps.report?.('reply never came back from the recogniser');
            this.set({ working: false, note: 'That reply was lost. Please say it again.' });
        }, ANSWER_MS);
        this.set({ held: false, tapped: false, deaf: false, working: true, note });
    }

    private settlePlayback(): void { this.quieten(this.worn && this.state.tapped ? 'headphones' : this.hush ? 'all' : 'none'); }

    private quieten(playback: PlaybackHold): void {
        if (playback === this.playback) return;
        this.playback = playback;
        this.quietly(this.deps.holdPlayback(playback));
    }

    private clearLimit(): void { this.cancelLimit?.(); this.cancelLimit = null; }
    private clearAnswer(): void { this.cancelAnswer?.(); this.cancelAnswer = null; }
    private quietly(work: Promise<unknown>): void { work.catch(() => this.deps.report?.('reply: a native call failed')); }
    private set(change: Partial<ReplyState>): void { this.state = { ...this.state, ...change }; this.deps.onState(this.state); }
}

/** Why replying is not possible on this phone, for the screen, or '' when it is. */
export function replyBlocked(has: { build: boolean; sentences: boolean; voice: boolean }, language: string): string {
    if (!has.build) return 'Replying needs the latest build';
    if (!has.sentences) return 'Download Sentence accuracy in Settings to reply aloud';
    if (!has.voice) return `Install a ${language} voice in Settings to reply aloud`;
    return '';
}
