import { CommitPolicy, PhraseCommitter, Hypothesis } from './phraseCommitter';
import { EchoRejector } from './echoRejector';
import { EngineRegistry } from './translationEngine';
import { destinationFor, OutputQueue, SpeechJob } from './outputRouter';
import { isNoisePhrase, resolveDirection, splitByLanguage } from './languageDetection';
import { TranslationQueue } from './translationQueue';
import { cleanRecognized, joinSegments, segment } from './textSegments';
import { repeatsEarlier, runsAway } from './translationLeak';
import { genderFromPitch, VoiceGender } from './voiceGender';
import { endsPress, Hold, lockRuns, RELEASE_GRACE_MS, spokenWhileHeld } from './speakerLock';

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
     * One-way speaking, the opposite of listenOnly: the wearer's speech, translated for the phone speaker.
     * The first sentence in either language fixes the direction for the conversation (see lockRuns); anything
     * later in the opposite language is the phone's own playback or the other person, and is dropped.
     */
    speakOnly?: boolean;
    /**
     * With speakOnly: the wearer holds a button while speaking (see hold()). Only phrases spoken while held
     * are translated, and each press locks the direction afresh, so the wearer may switch language per press.
     */
    pushToTalk?: boolean;
    /**
     * Only a short piece (SHORT_PIECE_UNITS words or characters at most) waits this long for its continuation.
     * Clause commits at every comma split lines into separate entries and utterances on the S24 ("Okay," /
     * "everyone," / "let's eat before it gets cold.", "奶奶，"), while holding every piece with stitchMs made
     * 30 of 31 turns slower. 0 keeps every piece separate. Speaking one way (speakOnly), every piece short of a
     * sentence end waits, since only the wearer is talking; see waitsForMore.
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

/** A piece that ends a sentence; anything else in Speaker mode is the wearer still going. */
function endsSentence(text: string): boolean {
    return /[。？！.?!]\s*$/.test(text);
}

/** Earlier lines given to translation; two fixed pronouns and tense on the family-zh bench. */
const CONTEXT_LINES = 2;

export interface SessionDependencies {
    engines: EngineRegistry;
    /** Resolves when playback finishes; false when nothing was played (speaker off, test input). */
    speak: (job: SpeechJob) => Promise<boolean | void>;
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
    /** Native sentence id to entries created from it; voice evidence arrives off the text path. */
    private segmentEntries = new Map<number, Set<string>>();
    private pendingSpeakers = new Map<number, number[]>();
    private activeSegmentId: number | null = null;
    /** When the committing sentence's audio was heard (wall clock), when the recogniser reports it. */
    private activeSpan: { from: number; to: number } | null = null;
    /** Speaker mode: the wearer's language, fixed by the first sentence heard in either; see lockRuns. */
    private speakingIn: string | null = null;
    /** Push to talk: the latest presses, newest last. */
    private holds: Hold[] = [];
    /** The committing clause's voice gender, when its pitch could be judged. */
    private activeGender: VoiceGender | undefined;

    constructor(
        private config: SessionConfig,
        private deps: SessionDependencies,
        private events: SessionEvents,
    ) {
        this.committer = new PhraseCommitter(config.commit, phrase => this.handlePhrase(phrase.id, phrase.text));
        this.queue = new OutputQueue(async job => {
            // Queue residence can exceed the echo window; remember output when it sounds, and when it stops.
            this.echo.remember(job.text, this.deps.now());
            const played = await this.deps.speak(job);
            if (played === false) this.echo.forget(job.text);
            else this.echo.remember(job.text, this.deps.now(), 'end');
        }, {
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

    /** Push to talk: the button went down or came up. Each press may be in either language. */
    hold(down: boolean): void {
        const now = this.deps.now();
        if (down) {
            // A new press is a new line: whatever the last one said is finished.
            this.closeOpen();
            this.holds = [...this.holds.slice(-7), { from: now, to: null }];
            this.speakingIn = null;
        } else {
            const last = this.holds[this.holds.length - 1];
            if (last && last.to === null) this.holds = [...this.holds.slice(0, -1), { from: last.from, to: now }];
            // The press's last piece closes its line (see handleRun); this is for a release whose decode never comes.
            if (this.open) this.armClose(RELEASE_GRACE_MS);
        }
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
        let runs = splitByLanguage(heard, [this.config.selfLanguage, this.config.otherLanguage]);
        if (this.config.speakOnly && this.config.pushToTalk && !spokenWhileHeld(this.holds, this.activeSpan, this.deps.now())) {
            // Not the wearer's turn: the phone's own playback after letting go, or someone else.
            this.deps.report?.('speaker mode dropped a phrase spoken while the button was up');
            return;
        }
        if (this.config.speakOnly) {
            const result = lockRuns(runs, this.speakingIn, [this.config.selfLanguage, this.config.otherLanguage],
                texts => joinSegments(texts.flatMap(text => segment(text))));
            if (result.locked && !this.speakingIn) this.deps.report?.(`speaker mode locked to ${result.locked}`);
            this.speakingIn = result.locked;
            // A count, never text: how often the phone heard its own voice or the other person.
            if (result.dropped) this.deps.report?.(`speaker mode dropped ${result.dropped} of ${runs.length} runs`);
            if (!result.text) return;
            // Once the opposite language is cut out, what is left is one line of the wearer's.
            runs = [{ text: result.text, language: result.locked }];
        }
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
        // Speaking one way, everything kept is the wearer's and is for the phone speaker.
        const speaker = this.config.speakOnly ? true : this.config.listenOnly ? isSelf === true : isSelf ?? (directedBy === 'language' ? from === this.config.selfLanguage : null);
        const stitchMs = this.config.stitchMs ?? 0;
        const now = this.deps.now();
        const open = this.open;
        // Holding to speak, pieces join until a sentence ends or the press does, and that sentence is translated
        // and shown at once. Its audio waits for the release (useConversation's speak): speaking while the button
        // was down masked the wearer's next sentence (S24, 15/12/2026). Speaking every comma piece translated
        // "two croissants," with nothing around it.
        const pressed = this.config.speakOnly === true && this.config.pushToTalk === true;
        const closesLine = pressed && (endsPress(this.holds, this.activeSpan) || endsSentence(text));
        const released = pressed && this.holds[this.holds.length - 1]?.to != null;
        if (open && open.entry.from === from && open.entry.to === to && now - open.at <= open.window) {
            // The same sentence continuing after a short pause: grow the entry instead of fragmenting it.
            const grown: ConversationEntry = { ...open.entry, original: joinSegments([...segment(open.entry.original), ...segment(text)]), status: 'pending' };
            this.submit(grown);
            if (pressed) {
                this.open = { entry: grown, at: now, window: Infinity };
                if (closesLine) this.closeOpen();
                else if (released) this.armClose(RELEASE_GRACE_MS);
            }
            else if (stitchMs > 0) { this.open = { entry: grown, at: now, window: stitchMs }; this.armClose(stitchMs); }
            else if (this.waitsForMore(grown.original)) {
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
        this.submit(entry);
        const shortStitchMs = this.config.shortStitchMs ?? 0;
        if (pressed) {
            if (closesLine) return;
            this.open = { entry, at: now, window: Infinity };
            if (released) this.armClose(RELEASE_GRACE_MS);
        }
        else if (stitchMs > 0) { this.open = { entry, at: now, window: stitchMs }; this.armClose(stitchMs); }
        else if (shortStitchMs > 0 && this.waitsForMore(text)) { this.open = { entry, at: now, window: shortStitchMs }; this.armClose(shortStitchMs); }
    }

    /**
     * Whether a piece waits for its continuation. In a room, only a short piece ending in a comma (see
     * continuesClause). Speaking one way every piece is the wearer's, so nobody else's turn is delayed by
     * waiting: anything short of a sentence end waits, and a long order is spoken whole rather than per comma.
     */
    private waitsForMore(text: string): boolean {
        return this.config.speakOnly ? !endsSentence(text) : continuesClause(text);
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
        if (this.config.listenOnly && entry.isSelf === true) return;
        this.enqueue(entry, entry.translated);
    }

    /** Language first, speaker as the fallback. Routing still follows the speaker. */
    private direction(text: string, isSelf: boolean | null) {
        if (this.config.listenOnly) return { from: this.config.otherLanguage, to: this.config.selfLanguage, directedBy: 'language' as const };
        if (this.config.speakOnly) {
            const from = this.speakingIn ?? this.config.selfLanguage;
            return { from, to: from === this.config.selfLanguage ? this.config.otherLanguage : this.config.selfLanguage, directedBy: 'language' as const };
        }
        const resolved = resolveDirection(text, this.config.selfLanguage, this.config.otherLanguage, isSelf);
        return { from: resolved.from, to: resolved.to, directedBy: resolved.source };
    }

    private async translate(entry: ConversationEntry): Promise<void> {
        // A line that grew while it waited is translated once, as its latest version, not once per piece.
        if (this.versions.get(entry.id) !== entry.original) return;
        try {
            const engine = this.deps.engines.select(this.config.preferOffline);
            const earlier = this.earlierEntries(entry);
            const context = earlier.map(other => other.original);
            const began = this.deps.now();
            let outcome = await engine.translate({ text: entry.original, from: entry.from, to: entry.to, signal: this.abort.signal, context });
            const first = this.deps.now() - began;
            const previous = earlier.filter(other => other.status === 'complete' && other.to === entry.to).map(other => other.translated);
            const ranAway = runsAway(outcome.text, entry.original);
            if (context.length && !this.stopped && (ranAway || repeatsEarlier(outcome.text, previous, entry.original))) {
                // The model rendered its context instead of this line; the line alone is the safer translation.
                const retried = this.deps.now();
                outcome = await engine.translate({ text: entry.original, from: entry.from, to: entry.to, signal: this.abort.signal, context: [] });
                this.deps.report?.(`translation repeated its context after ${first} ms, retried in ${this.deps.now() - retried} ms`);
            }
            if (this.stopped || this.versions.get(entry.id) !== entry.original) return;
            if (runsAway(outcome.text, entry.original)) {
                // Still running on without context: saying it aloud would put words in the wearer's mouth.
                this.deps.report?.(`translation ran on (${entry.original.length} chars in, ${outcome.text.length} out), not spoken`);
                const failed: ConversationEntry = { ...(this.entries.get(entry.id) ?? entry), status: 'failed' };
                if (this.open?.entry.id === entry.id) this.open = { ...this.open, entry: failed };
                this.publish(failed);
                return;
            }
            // Voice evidence may have relabelled the entry while it translated; build on the latest copy.
            const done: ConversationEntry = { ...(this.entries.get(entry.id) ?? entry), translated: outcome.text, status: 'complete' };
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
        const earlier: ConversationEntry[] = [];
        for (const [id, other] of this.entries) {
            if (id === entry.id) break;
            if (other.from === entry.from && other.original) earlier.push(other);
        }
        return earlier.slice(-CONTEXT_LINES);
    }

    /** Preserve phrase order while output waits for the currently speaking phrase. */
    private enqueue(entry: ConversationEntry, translated: string): void {
        this.queue.enqueue({
            id: entry.id,
            text: translated,
            language: entry.to,
            destination: destinationFor(entry.isSelf),
            gender: entry.voiceGender,
        });
    }

    private publish(entry: ConversationEntry): void {
        this.entries.set(entry.id, entry);
        this.events.onEntry(entry);
    }
}
