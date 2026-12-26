import { CommitPolicy, PhraseCommitter, Hypothesis } from './phraseCommitter';
import { EchoRejector } from './echoRejector';
import { EngineRegistry } from './translationEngine';
import { destinationFor, OutputQueue, Said, SpeechJob } from './outputRouter';
import { LINE_LIFE_MS, RoomYield } from './roomYield';
import { isNoisePhrase, resolveDirection, splitByLanguage, whollyIn } from './languageDetection';
import { TranslationQueue } from './translationQueue';
import { cleanRecognized, joinSegments, segment } from './textSegments';
import { contextLines, translateLine } from './lineTranslation';
import { genderFromPitch, VoiceGender } from './voiceGender';

export interface ConversationEntry {
    id: string;
    original: string;
    translated: string;
    /** True for the wearer, false for anyone else, null while unresolved. */
    isSelf: boolean | null;
    from: string;
    to: string;
    /** Whether the direction came from the words themselves or from who was speaking. */
    directedBy: 'language' | 'speaker';
    /** Conversation-local voice evidence. It never changes physical output routing by itself. */
    speakerId?: string;
    speakerConfidence?: 'learning' | 'stable' | 'unresolved';
    /** Judged from the clause's pitch; picks a male or female voice for the spoken translation. */
    voiceGender?: VoiceGender;
    status: 'pending' | 'complete' | 'failed';
}

export interface SessionConfig {
    /** The wearer's language. Their speech is translated into the other language. */
    selfLanguage: string;
    otherLanguage: string;
    /** Kept for engine selection; every engine is offline since DeepL was removed. */
    preferOffline: boolean;
    commit: CommitPolicy;
    maxQueueDepth: number;
    /**
     * Pieces of one sentence arriving within this window, in the same direction, join one entry
     * that is retranslated as it grows and spoken once when the window closes. 0 keeps every
     * committed phrase as its own entry, spoken as soon as it is translated.
     */
    stitchMs?: number;
    /**
     * One-way listening: everything heard is the other language, translated into the wearer's for their
     * headphones. Phrases are not split by language, so a name like "Daniel" inside Chinese stays in its line.
     */
    listenOnly?: boolean;
    /**
     * Only a short piece (SHORT_PIECE_UNITS words or characters at most) waits this long for its continuation.
     * Clause commits at every comma split lines into separate entries and utterances on the S24 ("Okay," /
     * "everyone," / "let's eat before it gets cold.", "奶奶，"), while holding every piece with stitchMs made
     * 30 of 31 turns slower. 0 keeps every piece separate; see continuesClause.
     */
    shortStitchMs?: number;
}

const SHORT_PIECE_UNITS = 3;

/** Words, or Chinese characters, ignoring punctuation. */
function speechUnits(text: string): number {
    return segment(text).filter(unit => /[\p{L}\p{N}]/u.test(unit)).length;
}

/**
 * A short piece that ends mid-sentence. On the S24, short pieces ending in a comma ("Wow,", "Seriously, though,",
 * "Okay,") were continued 0.5 to 1.6 s later, while short complete sentences ("Good idea.", "Which university?")
 * were followed 1.4 to 4.2 s later, usually by someone else, so only the former wait.
 */
function continuesClause(text: string): boolean {
    return speechUnits(text) <= SHORT_PIECE_UNITS && /[,，、]\s*$/.test(text);
}

export interface SessionDependencies {
    engines: EngineRegistry;
    /** Resolves when playback finishes, with what became of the line. */
    speak: (job: SpeechJob) => Promise<Said>;
    /** Face to face: lines wait for a gap in the room, and the phone's own voice is told from a person's. */
    room?: Pick<RoomYield, 'gap' | 'heardItself'>;
    /**
     * Whether a voice embedding belongs to the wearer. `SpeakerVerifier.identify` satisfies
     * this directly. Returning null means unresolved, which routes to the earbuds rather
     * than the phone speaker. Listening one way, only a confident match (true) matters: it
     * keeps that line out of the wearer's own ear.
     */
    identify: (embedding: number[]) => boolean | null;
    /** Optional group tracker; unlike identify(), this labels voices but cannot broadcast them. */
    track?: (embedding: number[]) => { id: string | null; confidence: 'learning' | 'stable' | 'unresolved' };
    now: () => number;
    /** Timer used to close a stitched sentence; injectable so tests control time. */
    schedule?: (callback: () => void, ms: number) => () => void;
    /**
     * Durations only, never phrase text, for the timing log. A live run showed one translation taking 5.4 s
     * against a usual 1 to 1.5 s, which the log could not attribute to the retry below or to a busy phone.
     */
    report?: (message: string) => void;
}

const defaultSchedule = (callback: () => void, ms: number) => { const timer = setTimeout(callback, ms); return () => clearTimeout(timer); };

export interface SessionEvents {
    /** Fired on every state change of an entry so captions can follow along. */
    onEntry: (entry: ConversationEntry) => void;
    onError: (message: string) => void;
    onBacklog: (depth: number) => void;
}

/**
 * The spine of a conversation. Recognition hypotheses arrive, and what leaves is routed,
 * translated speech plus captions.
 *
 * Every step it composes is independently tested; this owns only the order they run in and
 * the decisions between them. Speaker identity is injected rather than computed here, so
 * verification can land without touching this file, and so a session can be exercised
 * without a microphone.
 */
export class ConversationSession {
    private committer: PhraseCommitter;
    private echo = new EchoRejector();
    private queue: OutputQueue;
    private entries = new Map<string, ConversationEntry>();
    private embedding: number[] | null = null;
    private stopped = false;
    private translations: TranslationQueue<ConversationEntry>;
    private abort = new AbortController();
    /** The sentence still allowed to grow, and when its last piece arrived. */
    private open: { entry: ConversationEntry; at: number; window: number } | null = null;
    private cancelClose: (() => void) | null = null;
    /** Latest original text per entry id, so a translation of an earlier, shorter version is ignored. */
    private versions = new Map<string, string>();
    private spoken = new Set<string>();
    /** When each entry's words were heard, to tell the phone's own voice; kept only with deps.room. */
    private spans = new Map<string, { from: number; to: number }>();
    /** Native sentence id to entries created from it; voice evidence arrives off the text path. */
    private segmentEntries = new Map<number, Set<string>>();
    private pendingSpeakers = new Map<number, number[]>();
    private activeSegmentId: number | null = null;
    /** When the committing sentence's audio was heard (wall clock), when the recogniser reports it. */
    private activeSpan: { from: number; to: number } | null = null;
    /** The committing clause's voice gender, when its pitch could be judged. */
    private activeGender: VoiceGender | undefined;

    constructor(
        private config: SessionConfig,
        private deps: SessionDependencies,
        private events: SessionEvents,
    ) {
        this.committer = new PhraseCommitter(config.commit, phrase => this.handlePhrase(phrase.id, phrase.text));
        const room = deps.room;
        this.queue = new OutputQueue(async job => {
            let said: Said;
            await this.aloud(job.text, async () => (said = await this.deps.speak(job)) !== false);
            return said;
        }, {
            room: room && { gap: again => room.gap(again), stale: job => {
                const old = this.deps.now() - (job.at ?? 0) > LINE_LIFE_MS;
                if (old) this.deps.report?.('speech dropped: no gap in time, the caption stays');
                return old;
            } },
            maxDepth: config.maxQueueDepth,
            onBacklog: depth => this.events.onBacklog(depth),
            onError: error => this.events.onError(error.message),
        });
        this.translations = new TranslationQueue(entry => this.translate(entry),
            () => { if (!this.stopped) this.events.onError('Translation processing failed.'); });
    }

    /**
     * Feed one recognition hypothesis, with the voice embedding for the speech it came
     * from when the recognizer can supply one. The embedding travels with the hypothesis
     * rather than being looked up by timestamp, because a phrase is committed after the
     * audio that produced it has passed and no shared clock relates the two.
     */
    observe(hypothesis: Hypothesis, embedding?: number[]): void {
        if (this.stopped) return;
        // Live-only partials come from the streaming model while a sentence model commits text;
        // committing them too would translate every sentence twice.
        if (hypothesis.live && !hypothesis.isFinal) return;
        this.embedding = embedding?.length ? embedding : null;
        this.activeSegmentId = Number.isFinite(hypothesis.segmentId) ? hypothesis.segmentId! : null;
        this.activeSpan = Number.isFinite(hypothesis.spokenFrom) && Number.isFinite(hypothesis.spokenTo)
            ? { from: hypothesis.spokenFrom!, to: hypothesis.spokenTo! } : null;
        this.activeGender = genderFromPitch(hypothesis.voicePitchHz, hypothesis.voicedFrames);
        this.committer.observe(hypothesis);
        const segmentId = this.activeSegmentId;
        this.activeSegmentId = null;
        this.activeSpan = null;
        this.activeGender = undefined;
        if (segmentId !== null) {
            const pending = this.pendingSpeakers.get(segmentId);
            if (pending) { this.pendingSpeakers.delete(segmentId); this.observeSpeaker(segmentId, pending); }
        }
    }

    /** Add conversation-local identity after text is already translating. */
    observeSpeaker(segmentId: number, embedding: number[]): void {
        if (this.stopped || !embedding.length) return;
        const ids = this.segmentEntries.get(segmentId);
        if (!ids?.size) { this.pendingSpeakers.set(segmentId, embedding); return; }
        const tracked = this.deps.track?.(embedding);
        // Listening one way, the wearer's own words must never be played back into their ear. The voice
        // evidence arrives after the text, but before the translation finishes, so the entry is marked
        // here and speakOnce refuses it. Only a confident match counts: unsure stays someone else.
        const wearer = this.config.listenOnly === true && this.deps.identify(embedding) === true;
        if (!tracked && !wearer) return;
        ids.forEach(id => {
            const entry = this.entries.get(id);
            if (!entry) return;
            this.publish({
                ...entry,
                ...(tracked ? { speakerId: tracked.id ?? undefined, speakerConfidence: tracked.confidence } : {}),
                ...(wearer ? { isSelf: true } : {}),
            });
        });
        this.segmentEntries.delete(segmentId);
    }

    /** End the turn. Pending speech is dropped and no further work is accepted. */
    stop(): void {
        this.stopped = true;
        this.abort.abort();
        this.translations.cancel();
        this.queue.cancel();
        this.committer.reset();
        this.embedding = null;
        this.cancelClose?.();
        this.cancelClose = null;
        this.open = null;
        this.segmentEntries.clear();
        this.pendingSpeakers.clear();
    }

    /** Play something while listening, so its echo is not taken for someone talking; also used for a line tapped to hear again. */
    async aloud(text: string, play: () => Promise<boolean>): Promise<boolean> {
        // Queue residence can exceed the echo window; remember output when it sounds, and when it stops.
        this.echo.remember(text, this.deps.now());
        const played = await play();
        if (played) this.echo.remember(text, this.deps.now(), 'end');
        else this.echo.forget(text);
        return played;
    }

    /** Phrases waiting to be spoken, so the interface can show that playback is behind. */
    get backlog(): number { return this.queue.depth; }

    /**
     * Recognised text with any stretch matching our recent spoken output removed. Live captions use
     * this too. Echo is removed acoustically first (the native EchoCanceller); this catches what leaks
     * through. Speech in the language being played is never dropped wholesale: on the S24 that deleted
     * people who answered while the phone was still talking.
     */
    audible(text: string, span?: { from: number; to: number } | null): string {
        // Echo timing uses the wall clock; a sentence reports when its audio was heard, which a late decode needs.
        // When the words began tells a fragment of our playback from someone answering after it.
        // Only the sentence model reports a span, and it does not stutter; collapsing would delete 来来来 and 中中中.
        return cleanRecognized(this.echo.strip(text, span ? span.to : this.deps.now(), span?.from), !span);
    }

    /** A committed phrase: remove our own playback, split it by language, then handle each run. */
    private handlePhrase(id: string, text: string): void {
        const heard = this.audible(text, this.activeSpan);
        if (!heard || isNoisePhrase(heard)) return;
        if (this.config.listenOnly) { this.handleRun(id, heard); return; }
        const runs = splitByLanguage(heard, [this.config.selfLanguage, this.config.otherLanguage]);
        // A single-language phrase keeps its id; runs of a mixed phrase get stable suffixes.
        runs.forEach((run, index) => this.handleRun(runs.length === 1 ? id : `${id}-${index}`, run.text));
    }

    /** One language run: attribute it, translate it, then speak it. */
    private handleRun(id: string, text: string): void {
        // Without an embedding the speaker is unresolved, which is the safe direction.
        const isSelf = this.embedding ? this.deps.identify(this.embedding) : null;
        const tracked = this.embedding ? this.deps.track?.(this.embedding) : undefined;
        // Direction comes from the language that was spoken. Nobody announces their turn at
        // a table, and the words are a better signal than a button or a voice match.
        const { from, to, directedBy } = this.direction(text, isSelf);
        // Until voice matching exists, the language stands in for the speaker: at a table
        // with two languages, the one being spoken says who is speaking. It is only a
        // stand-in, and it cannot separate two people sharing a language, which is exactly
        // the case voice matching is for.
        const speaker = this.config.listenOnly ? isSelf === true : isSelf ?? (directedBy === 'language' ? from === this.config.selfLanguage : null);
        const stitchMs = this.config.stitchMs ?? 0;
        const now = this.deps.now();
        const span = this.activeSpan;
        // Whoever speaks has read what was waiting to be said to them.
        if (this.deps.room && !(span && this.deps.room.heardItself(span))) {
            const answered = this.queue.answered(from);
            if (answered) this.deps.report?.(`speech dropped: ${answered} answered before a gap, the caption stays`);
        }
        const open = this.open;
        if (open && open.entry.from === from && open.entry.to === to && now - open.at <= open.window) {
            // The same sentence continuing after a short pause: grow the entry instead of fragmenting it.
            const grown: ConversationEntry = { ...open.entry, original: joinSegments([...segment(open.entry.original), ...segment(text)]), status: 'pending' };
            const before = this.spans.get(grown.id);
            if (span && before) this.spans.set(grown.id, { from: before.from, to: span.to });
            this.submit(grown);
            if (stitchMs > 0) { this.open = { entry: grown, at: now, window: stitchMs }; this.armClose(stitchMs); }
            else if (continuesClause(grown.original)) {
                // Still a short piece mid-sentence ("Okay," then "everyone,"): keep waiting for the rest.
                this.open = { entry: grown, at: now, window: open.window };
                this.armClose(open.window);
            } else {
                // A short piece has found its continuation; the joined sentence is spoken as soon as it is translated.
                this.cancelClose?.();
                this.cancelClose = null;
                this.open = null;
            }
            return;
        }
        this.closeOpen();
        const entry: ConversationEntry = {
            id, original: text, translated: '', isSelf: speaker, from, to, directedBy,
            speakerId: tracked?.id ?? undefined, speakerConfidence: tracked?.confidence,
            voiceGender: this.activeGender,
            status: 'pending',
        };
        if (this.activeSegmentId !== null) {
            const ids = this.segmentEntries.get(this.activeSegmentId) ?? new Set<string>();
            ids.add(entry.id);
            this.segmentEntries.set(this.activeSegmentId, ids);
        }
        if (span && this.deps.room) this.spans.set(entry.id, span);
        this.submit(entry);
        const shortStitchMs = this.config.shortStitchMs ?? 0;
        if (stitchMs > 0) { this.open = { entry, at: now, window: stitchMs }; this.armClose(stitchMs); }
        else if (shortStitchMs > 0 && continuesClause(text)) { this.open = { entry, at: now, window: shortStitchMs }; this.armClose(shortStitchMs); }
    }

    private submit(entry: ConversationEntry): void {
        this.versions.set(entry.id, entry.original);
        this.publish(entry);
        this.translations.enqueue(entry);
    }

    private armClose(ms: number): void {
        this.cancelClose?.();
        this.cancelClose = (this.deps.schedule ?? defaultSchedule)(() => this.closeOpen(), ms);
    }

    /** The sentence is finished: speak it if its latest version is translated, otherwise when it is. */
    private closeOpen(): void {
        const open = this.open;
        if (!open) return;
        this.cancelClose?.();
        this.cancelClose = null;
        this.open = null;
        if (open.entry.status === 'complete') this.speakOnce(open.entry);
    }

    private speakOnce(entry: ConversationEntry): void {
        if (this.stopped || this.spoken.has(entry.id)) return;
        this.spoken.add(entry.id);
        // shortcut: the wearer's line is still translated and shown, only never spoken, so a wrong voice
        // match costs nothing but silence for one line. Upgrade to skipping the translation once the
        // match threshold has been measured on real sessions; until then it costs translator time.
        if (this.config.listenOnly && (entry.isSelf === true || this.understood(entry))) return;
        // The phone's own voice stays readable, in case it was a person after all, but is not said back to the room.
        const span = this.spans.get(entry.id);
        if (span && this.deps.room?.heardItself(span)) { this.deps.report?.('speech skipped: the phone heard itself, the caption stays'); return; }
        this.enqueue(entry, entry.translated);
    }

    /**
     * Listening one way, a line already in the wearer's language: usually the wearer, whom the voice match missed.
     * The translator was told it was Chinese and turned "you can't confess" into Chinese, in their own ear (S24, 22/12/2026).
     */
    private understood(entry: ConversationEntry): boolean {
        return this.config.listenOnly === true && whollyIn(entry.original, this.config.selfLanguage, this.config.otherLanguage);
    }

    /** Language first, speaker as the fallback. Routing still follows the speaker. */
    private direction(text: string, isSelf: boolean | null) {
        if (this.config.listenOnly) return { from: this.config.otherLanguage, to: this.config.selfLanguage, directedBy: 'language' as const };
        const resolved = resolveDirection(text, this.config.selfLanguage, this.config.otherLanguage, isSelf);
        return { from: resolved.from, to: resolved.to, directedBy: resolved.source };
    }

    private async translate(entry: ConversationEntry): Promise<void> {
        // A line that grew while it waited is translated once, as its latest version, not once per piece.
        if (this.versions.get(entry.id) !== entry.original) return;
        try {
            const { text, ranOn } = this.understood(entry) ? { text: entry.original, ranOn: false } : await translateLine(
                { engine: this.deps.engines.select(this.config.preferOffline), now: this.deps.now, signal: this.abort.signal, report: this.deps.report }, entry, this.earlierEntries(entry));
            if (this.stopped || this.versions.get(entry.id) !== entry.original) return;
            if (ranOn) {
                // Still running on without context: saying it aloud would put words in the wearer's mouth.
                this.deps.report?.(`translation ran on (${entry.original.length} chars in, ${text.length} out), not spoken`);
                const failed: ConversationEntry = { ...(this.entries.get(entry.id) ?? entry), status: 'failed' };
                if (this.open?.entry.id === entry.id) this.open = { ...this.open, entry: failed };
                this.publish(failed);
                return;
            }
            // Voice evidence may have relabelled the entry while it translated; build on the latest copy.
            const done: ConversationEntry = { ...(this.entries.get(entry.id) ?? entry), translated: text, status: 'complete' };
            this.publish(done);
            // A sentence that may still grow is spoken when it closes, not piece by piece.
            if (this.open?.entry.id === entry.id) this.open = { ...this.open, entry: done };
            else this.speakOnce(done);
        } catch (error) {
            if (this.stopped || this.versions.get(entry.id) !== entry.original) return;
            // The original is kept so a failed phrase can be retried or read.
            const failed: ConversationEntry = { ...(this.entries.get(entry.id) ?? entry), status: 'failed' };
            if (this.open?.entry.id === entry.id) this.open = { ...this.open, entry: failed };
            this.publish(failed);
            this.events.onError(error instanceof Error ? error.message : 'Translation failed.');
        }
    }

    /** The entries before this one in the same source language, oldest first; entries keep arrival order. */
    private earlierEntries(entry: ConversationEntry): ConversationEntry[] {
        const all = [...this.entries.values()];
        const index = all.findIndex(other => other.id === entry.id);
        return contextLines((index === -1 ? all : all.slice(0, index)).filter(other => !this.understood(other)), entry.from);
    }

    /** Preserve phrase order while output waits for the currently speaking phrase. */
    private enqueue(entry: ConversationEntry, translated: string): void {
        this.queue.enqueue({
            id: entry.id,
            text: translated,
            language: entry.to,
            destination: destinationFor(entry.isSelf),
            gender: entry.voiceGender,
            at: this.deps.now(),
        });
    }

    private publish(entry: ConversationEntry): void {
        this.entries.set(entry.id, entry);
        this.events.onEntry(entry);
    }
}
