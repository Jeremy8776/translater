import type { ConversationEntry, SessionDependencies, SessionEvents } from './conversationSession';
import type { Hypothesis } from './phraseCommitter';
import { isNoisePhrase } from './languageDetection';
import { contextLines, translateLine } from './lineTranslation';
import { OutputQueue } from './outputRouter';
import { ReplyEcho } from './replyEcho';
import { cleanRecognized, joinSegments, segment } from './textSegments';
import { TranslationQueue } from './translationQueue';
import { genderFromPitch } from './voiceGender';

/**
 * The wearer's replies inside Listen: one press is one line, translated into the other language and said on the
 * phone speaker. Listen's own session knows nothing about them; withReplies() below keeps the phone's voice out of it.
 *
 * Replies have their own translation and speech queues, so an answer does not wait behind lines still queued for
 * the headphones (the translator itself still finishes the line it is on). They end with the conversation.
 *
 * Invariants: every line here is the wearer's, whatever a voice match says; a line that failed to translate is
 * shown and never spoken; reports carry lengths and counts, never words.
 */

/** One press as the native recogniser heard it; text is '' when nothing was said. */
export interface HeardReply { text: string; spokenFrom: number; spokenTo: number; voicePitchHz?: number; voicedFrames?: number }

type Dependencies = Pick<SessionDependencies, 'engines' | 'speak' | 'now' | 'report'> & {
    /** True from hearing a reply until the last one has been said, or could not be. */
    onSaying?: (busy: boolean) => void;
};

export class ReplyTurns {
    private entries: ConversationEntry[] = [];
    private echo = new ReplyEcho();
    private abort = new AbortController();
    private translations: TranslationQueue<ConversationEntry>;
    private output: OutputQueue;
    private translating = 0;

    constructor(
        private languages: { self: string; other: string },
        private deps: Dependencies,
        private events: Pick<SessionEvents, 'onEntry' | 'onError'>,
    ) {
        this.translations = new TranslationQueue(entry => this.translate(entry), () => this.fail('Your reply could not be translated.'));
        this.output = new OutputQueue(async job => {
            const ended = this.echo.begin(job.text, this.deps.now());
            let played = true;
            // An error part way through has still put some of the reply into the room, so it counts as played.
            try { played = await this.deps.speak(job) !== false; }
            finally { ended(this.deps.now(), played); }
        }, { maxDepth: Infinity, onBacklog: () => this.progress(), onError: error => this.fail(error.message) });
    }

    /** A press has been recognised. Returns whether it held anything to say. */
    hear(heard: HeardReply): boolean {
        if (this.abort.signal.aborted) return false;
        const text = joinSegments(segment(cleanRecognized(heard.text, false)));
        if (!text || isNoisePhrase(text)) return false;
        const entry: ConversationEntry = {
            id: `reply-${this.deps.now()}-${this.entries.length}`, original: text, translated: '', isSelf: true,
            from: this.languages.self, to: this.languages.other, directedBy: 'speaker',
            voiceGender: genderFromPitch(heard.voicePitchHz, heard.voicedFrames), status: 'pending',
        };
        this.entries.push(entry);
        this.events.onEntry(entry);
        this.translating++;
        this.progress();
        this.translations.enqueue(entry);
        return true;
    }

    private progress(): void { if (!this.abort.signal.aborted) this.deps.onSaying?.(this.translating + this.output.depth > 0); }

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
        this.translations.cancel();
        this.output.cancel();
    }

    private async translate(entry: ConversationEntry): Promise<void> {
        try {
            const before = this.entries.slice(0, this.entries.findIndex(item => item.id === entry.id));
            const { text, ranOn } = await translateLine(
                { engine: this.deps.engines.select(true), now: this.deps.now, signal: this.abort.signal, report: this.deps.report },
                entry, contextLines(before, entry.from));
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
