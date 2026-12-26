import type { ConversationEntry, SessionDependencies, SessionEvents } from './conversationSession';
import type { Hypothesis } from './phraseCommitter';
import { isNoisePhrase } from './languageDetection';
import { contextLines, LineTranslation, translateLine } from './lineTranslation';
import { BASE_RATE, OutputQueue } from './outputRouter';
import { ReplyEcho } from './replyEcho';
import { cleanRecognized, joinSegments, segment } from './textSegments';
import { TranslationQueue } from './translationQueue';
import { genderFromPitch } from './voiceGender';

/**
 * The wearer's replies inside Listen: each press, or phrase from an open microphone, is one line, translated into the
 * other language and said on the phone speaker. Listen's own session knows nothing about them; withReplies() below keeps the phone's voice out of it.
 *
 * Replies have their own translation and speech queues, so an answer does not wait behind lines still queued for
 * the headphones (the translator itself still finishes the line it is on). They end with the conversation.
 *
 * An open microphone sends phrases while the wearer is still talking, so they are said as one speaker would: the next is
 * prepared while one plays, more that wait are said together, a little faster, and in one voice. What was said before a
 * pause is translated at once (draft), and used if the pause turns out to be the end.
 *
 * The family can be heard through an open microphone too. Their words go to Listen's session, not here
 * (RollingRecognizer.java), and their translation plays in the headphones while it stays open.
 *
 * Invariants: every line here is the wearer's, whatever a voice match says; a line that failed to translate is
 * shown and never spoken; reports carry lengths and counts, never words.
 */

/** Replies speed up less than Listen's lines: a stranger hears them once, with no caption to fall back on. */
const REPLY_MAX_RATE = BASE_RATE + 0.2;

/** One press as the native recogniser heard it; text is '' when nothing was said. */
export interface HeardReply { text: string; spokenFrom: number; spokenTo: number; voicePitchHz?: number; voicedFrames?: number }

type Dependencies = Pick<SessionDependencies, 'engines' | 'speak' | 'now' | 'report'> & {
    /** True from hearing a reply until the last one has been said, or could not be. */
    onSaying?: (busy: boolean) => void;
};

export class ReplyTurns {
    private entries: ConversationEntry[] = [];
    private echo = new ReplyEcho();
    /** Lines said in the wearer's headphones, whose microphone may pick them up. */
    private ear = new ReplyEcho();
    private abort = new AbortController();
    private translations: TranslationQueue<() => Promise<void>>;
    /** What was said before the last pause, being translated in case that was all of it. */
    private drafted: { text: string; work: Promise<LineTranslation | null>; stop: AbortController } | null = null;
    /** Voiced frames heard in each voice; one short phrase is a poor judge, and the voice must not change between them. */
    private voiced = { male: 0, female: 0 };
    private output: OutputQueue;
    private translating = 0;
    private repeating = 0;

    constructor(
        private languages: { self: string; other: string },
        private deps: Dependencies,
        private events: Pick<SessionEvents, 'onEntry' | 'onError'>,
    ) {
        this.translations = new TranslationQueue(work => work(), () => this.fail('Your reply could not be translated.'));
        this.output = new OutputQueue(job => this.sound(job.text, async () => await this.deps.speak(job) !== false), { maxDepth: Infinity, ahead: true, maxRate: REPLY_MAX_RATE, onBacklog: () => this.progress(), onError: error => this.fail(error.message) });
    }

    /** A press has been recognised. Returns whether it held anything to say. */
    hear(heard: HeardReply): boolean {
        if (this.abort.signal.aborted) return false;
        const text = sayable(heard.text);
        // Only the very same words: a draft of half a sentence is not the sentence.
        const ready = this.drafted?.text === text ? this.drafted.work : null;
        if (!ready) this.drafted?.stop.abort();
        this.drafted = null;
        if (!text) return false;
        if (this.ear.repeats(text, { from: heard.spokenFrom, to: heard.spokenTo })) {
            this.deps.report?.(`reply left out: ${text.length} chars are the line in the headphones`);
            return false;
        }
        const entry: ConversationEntry = {
            id: `reply-${this.deps.now()}-${this.entries.length}`, original: text, translated: '', isSelf: true,
            from: this.languages.self, to: this.languages.other, directedBy: 'speaker',
            voiceGender: this.voice(heard), status: 'pending',
        };
        this.entries.push(entry);
        this.events.onEntry(entry);
        this.translating++;
        this.progress();
        this.translations.enqueue(() => this.translate(entry, ready));
        return true;
    }

    /** The wearer has paused after these words and may go on; if they do not, hear() gets the same words next. */
    draft(heard: string): void {
        const text = sayable(heard);
        if (this.abort.signal.aborted || !text || this.drafted?.text === text) return;
        this.drafted?.stop.abort();
        const stop = new AbortController(), before = this.entries.length;
        const line = { original: text, from: this.languages.self, to: this.languages.other };
        const work = new Promise<LineTranslation | null>(resolve => {
            this.translations.enqueue(async () => {
                // A draft that fails is translated again as the reply, which reports it.
                resolve(stop.signal.aborted ? null : await this.line(line, this.entries.slice(0, before), stop.signal).catch(() => null));
            });
        });
        this.drafted = { text, work, stop };
    }

    /** Say an earlier reply again, tapped on the screen: it is in the room like any other, and the button says so. */
    async aloud(text: string, play: () => Promise<boolean>): Promise<boolean> {
        this.repeating++;
        this.progress();
        try { return await this.sound(text, play); }
        finally { this.repeating--; this.progress(); }
    }

    /** Say a line of Listen's in the headphones. The microphone may be open meanwhile, and must not take it for a reply. */
    async inEar<T>(text: string, play: () => Promise<T>): Promise<T> {
        const ended = this.ear.begin(text, this.deps.now());
        try { return await play(); } finally { ended(this.deps.now(), true); }
    }

    private async sound(text: string, play: () => Promise<boolean>): Promise<boolean> {
        const ended = this.echo.begin(text, this.deps.now());
        let played = true;
        // An error part way through has still put some of the reply into the room, so it counts as played.
        try { played = await play(); return played; }
        finally { ended(this.deps.now(), played); }
    }

    private line(line: Pick<ConversationEntry, 'original' | 'from' | 'to'>, before: ConversationEntry[], signal: AbortSignal): Promise<LineTranslation> {
        return translateLine({ engine: this.deps.engines.select(true), now: this.deps.now, signal, report: this.deps.report }, line, contextLines(before, line.from));
    }

    private voice(heard: HeardReply): ConversationEntry['voiceGender'] {
        const gender = genderFromPitch(heard.voicePitchHz, heard.voicedFrames);
        if (gender) this.voiced[gender] += heard.voicedFrames ?? 0;
        const { male, female } = this.voiced;
        return male === female ? gender : male > female ? 'male' : 'female';
    }

    private progress(): void { if (!this.abort.signal.aborted) this.deps.onSaying?.(this.translating + this.repeating + this.output.depth > 0); }

    /** Whether the phone is saying a reply; live captions would show it as someone talking. */
    sounding(): boolean { return this.echo.sounding(this.deps.now()); }

    /** What people said in a phrase heard over this span, without the reply the phone was saying. */
    clean(text: string, span: { from: number; to: number }): string {
        const left = this.echo.clean(text, span);
        if (left !== text) this.deps.report?.(`reply echo: ${text.length} chars heard over a reply, ${left.length} kept`);
        return left;
    }

    stop(): void {
        this.abort.abort();
        this.drafted?.stop.abort();
        this.translations.cancel();
        this.output.cancel();
    }

    private async translate(entry: ConversationEntry, ready: Promise<LineTranslation | null> | null): Promise<void> {
        try {
            const before = this.entries.slice(0, this.entries.findIndex(item => item.id === entry.id));
            const early = await ready;
            if (early) this.deps.report?.('reply translated in the pause');
            const { text, ranOn } = early ?? await this.line(entry, before, this.abort.signal);
            if (this.abort.signal.aborted) return;
            if (ranOn) {
                this.deps.report?.(`reply translation ran on (${entry.original.length} chars in, ${text.length} out), not spoken`);
                this.publish({ ...entry, status: 'failed' });
                return;
            }
            this.publish({ ...entry, translated: text, status: 'complete' });
            this.output.enqueue({ id: entry.id, text, language: entry.to, destination: 'reply', gender: entry.voiceGender });
        } catch (error) {
            if (this.abort.signal.aborted) return;
            this.publish({ ...entry, status: 'failed' });
            this.fail(error instanceof Error ? error.message : 'Your reply could not be translated.');
        } finally {
            this.translating--;
            this.progress();
        }
    }

    private publish(entry: ConversationEntry): void {
        this.entries = this.entries.map(item => (item.id === entry.id ? entry : item));
        this.events.onEntry(entry);
    }

    private fail(message: string): void { if (!this.abort.signal.aborted) this.events.onError(message); }
}

/** Recognised words as they will be said, or '' when there is nothing in them to say. */
function sayable(heard: string): string {
    const text = joinSegments(segment(cleanRecognized(heard, false)));
    return isNoisePhrase(text) ? '' : text;
}

interface Listening {
    observe(value: Hypothesis, embedding?: number[]): void;
    observeSpeaker(segmentId: number, embedding: number[]): void;
    stop(): void;
}

/** Listen's session with the phone's own replies taken out of what it hears, and both ending together. */
export function withReplies(session: Listening, replies: ReplyTurns): Listening {
    return {
        observe: (value, embedding) => {
            if (!value.isFinal || value.spokenFrom === undefined || value.spokenTo === undefined) { session.observe(value, embedding); return; }
            const text = replies.clean(value.text, { from: value.spokenFrom, to: value.spokenTo });
            if (text) session.observe(text === value.text ? value : { ...value, text }, embedding);
        },
        observeSpeaker: (segmentId, embedding) => session.observeSpeaker(segmentId, embedding),
        stop: () => { replies.stop(); session.stop(); },
    };
}
