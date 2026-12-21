import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { RecognitionService } from '../services/recognitionService';
import { RecognitionInstallService } from '../services/recognitionInstallService';
import { ConversationEntry, ConversationSession } from '../services/conversationSession';
import { ConversationCapture } from '../services/conversationCapture';
import { EngineRegistry } from '../services/translationEngine';
import { createOnDeviceEngine } from '../services/engines/onDeviceEngine';
import { createLlmEngine } from '../services/engines/llmEngine';
import { isRequestingPermission } from '../services/permissionService';
import { OfflineSpeechService } from '../services/offlineSpeechService';
import { LiveCaption, LiveLine } from '../services/liveCaption';
import { waitForQuiet } from '../services/quietGate';
import { BargeIn, YIELD_GRACE_MS } from '../services/roomYield';
import { SpeakerTracker } from '../services/speakerTracker';
import { PreferencesService } from '../services/preferencesService';
import { preference } from '../config/voiceChoice';
import { DEFAULT_MICROPHONE_PROCESSING, MicrophoneProcessing } from '../config/microphone';
import { SpeechJob } from '../services/outputRouter';
import { ScreenAwake } from '../services/screenAwake';
import { getLanguage, languageCode } from '../config/languages';
import { ReplyTurns, withReplies } from '../services/replyTurns';
import { replyBlocked, ReplyControl, ReplyState, RESTING } from '../services/replyControl';
import { ConversationView, HELD_PLAYBACK_LIMIT_MS, modePlan, SpeakerInput } from '../config/conversationModes';
import { RoomLevel } from '../services/roomLevel';
import { SpeakerVerifier } from '../services/speakerVerification';
import { SpeakerProfileService } from '../services/speakerProfileService';
import { TranscriptKeeper, transcriptFiles } from '../services/transcriptStore';

/** Durations only, never phrase text; readable with `adb logcat -s ReactNativeJS`. */
function timingLog(message: string): void {
    // eslint-disable-next-line no-console
    console.log(`[timing] ${message}`);
}

/** Settings, not speech: voice identifiers chosen or assigned by hand, so a phone's setup can be read back. */
function settingsLog(message: string): void {
    // eslint-disable-next-line no-console
    console.log(`[settings] ${message}`);
}

export interface ConversationOptions {
    selfLanguage: string; otherLanguage: string;
    /** False keeps translations meant for the phone speaker on screen only; read at each utterance. */
    speakerAllowed?: boolean;
    /** Listen, Face to face or Speaker; see modePlan. Read at start. */
    view: ConversationView;
    /** Speaker mode only: hold to talk or open mic. Read at start. */
    speakerInput?: SpeakerInput;
}

/** A transcript belongs to its mode and language pair; Speaker is kept apart from Face to face. */
function scopeOf(options: ConversationOptions) {
    return { listen: options.view === 'listen', speaker: options.view === 'speaker', selfLanguage: options.selfLanguage, otherLanguage: options.otherLanguage };
}

/** Adapt the tested capture lifetime to React without depending on render callback identity. */
export function useConversation(options: ConversationOptions) {
    const [entries, setEntries] = useState<ConversationEntry[]>([]);
    const [listening, setListening] = useState(false);
    const [starting, setStarting] = useState(false);
    const [error, setError] = useState('');
    const [backlog, setBacklog] = useState(0);
    /** True when the room is too quiet for recognition to work; see RoomLevel. */
    const [quiet, setQuiet] = useState(false);
    const roomLevel = useRef(new RoomLevel()).current;
    /** Whether offline speech is set up; null while the phone is still being checked, so no screen claims it is missing. */
    const [available, setAvailable] = useState<boolean | null>(null);
    const [input, setInput] = useState<{ name: string; phoneMicrophone: boolean } | null>(null);
    /** Uncommitted recognition text; short phrases otherwise show nothing until the speaker pauses. */
    const [hearing, setHearing] = useState('');
    /** True while the running session saves audio for replay, so the screen can say so. */
    const [recording, setRecording] = useState(false);
    /** Live translation of the words still arriving, per language run. */
    const [live, setLive] = useState<LiveLine[]>([]);
    const captionRef = useRef<LiveCaption | null>(null);
    /** The running session, so live text passes the same own-voice filter as committed phrases. */
    const sessionRef = useRef<ConversationSession | null>(null);
    const service = useRef(new RecognitionService()).current;
    const mounted = useRef(true);
    const optionsRef = useRef(options);
    optionsRef.current = options;
    /** Phrase id to the moment it was published, then translated; content-free latency evidence. */
    const timings = useRef(new Map<string, number>()).current;
    /** Metadata-only speaker updates must not look like a second translation completion. */
    const settledTranslations = useRef(new Set<string>()).current;
    /** Do not duplicate a recorded screen entry when its speaker label arrives later. */
    const recordedEntries = useRef(new Map<string, string>()).current;
    /** Processing used by the running capture, read when speaking. */
    const processingRef = useRef<MicrophoneProcessing>(DEFAULT_MICROPHONE_PROCESSING);
    const recordingRef = useRef(false);
    /** Voices chosen in Settings, per language and gender; read at each start so a change applies next session. */
    const chosenVoices = useRef<Record<string, string>>({});
    /** The cloud voices switch, read with them: off means no translated text leaves the phone to be spoken. */
    const cloudVoices = useRef(false);
    /** Whether the voice detector hears someone talking right now. */
    const roomSpeaking = useRef(false);
    /** Face to face: someone talking over a translation stops it (services/roomYield.ts). */
    const bargeRef = useRef<BargeIn | null>(null);
    if (!bargeRef.current) bargeRef.current = new BargeIn(() => {
        timingLog('speech stopped: someone kept talking over it, the caption stays');
        void OfflineSpeechService.stop();
    });
    const bargeIn = bargeRef.current;
    /**
     * Whether the display is being held on. False means the phone sleeps at its own timeout and
     * takes the session with it, which is a build without the native bridge, so say so on screen.
     */
    const [awake, setAwake] = useState(true);
    /** Speaker mode: whether the hold button is down. */
    const [held, setHeld] = useState(false);
    const heldRef = useRef(false);
    /** Listen's reply button: its state, why it cannot be used ('' when it can), and the running session's replies. */
    const [reply, setReply] = useState<ReplyState>(RESTING);
    const [replyBlock, setReplyBlock] = useState('');
    const repliesRef = useRef<ReplyTurns | null>(null);
    const replyRef = useRef<ReplyControl | null>(null);
    if (!replyRef.current) replyRef.current = new ReplyControl({
        holdPlayback: value => OfflineSpeechService.holdPlayback(value), holdReply: down => service.holdReply(down),
        onState: state => { if (mounted.current) setReply(state); }, report: timingLog,
    });
    const replyControl = replyRef.current;
    /** Writes the transcript to the phone, so it outlives Stop, a mode switch and the app being killed. */
    const keeper = useRef<TranscriptKeeper | null>(null);
    if (!keeper.current) keeper.current = new TranscriptKeeper(transcriptFiles(), { report: timingLog });
    const transcript = keeper.current;

    /** Device speech currently follows system output; destination-specific native routing is pending. */
    const speak = useCallback(async (job: SpeechJob): Promise<boolean> => {
        const translated = timings.get(job.id);
        // A test recording stands in for the room; speaking would put sound in the room it replaces.
        // Listen plays only in headphones (never the room), so a test recording still exercises its speech and voices.
        const listen = optionsRef.current.view === 'listen';
        const plan = modePlan(optionsRef.current.view, optionsRef.current.selfLanguage, optionsRef.current.otherLanguage, optionsRef.current.speakerInput);
        if (processingRef.current === 'file' && (!listen || job.destination === 'reply')) { timingLog('speech skipped for test input'); timings.delete(job.id); return false; }
        // With the phone speaker switched off, the other person reads the translation on screen instead.
        if (job.destination === 'speaker' && optionsRef.current.speakerAllowed === false && !plan.speakerAlways) { timingLog('speech kept on screen, speaker off'); timings.delete(job.id); return false; }
        const began = Date.now();
        // Hold to talk: silent while the button is down. Speaking there masked the wearer's next sentence and
        // the phone heard its own voice (S24, 15/12/2026); the line shows on screen and plays at the release.
        const held = plan.holdToSpeak && optionsRef.current.view === 'speaker'
            ? await waitForQuiet(() => heldRef.current, { maxWaitMs: HELD_PLAYBACK_LIMIT_MS }) : 0;
        // Face to face gives way to people: a line ready while someone talks gets one breath, then is dropped.
        // They have read it on screen already; queuing it (up to 1.5 s before 14/12/2026) played it over their reply.
        // Listen never waits: headphones cannot mask the room.
        // Speaker waits for the wearer's next breath, never dropping the line; see ModePlan.breathWaitMs.
        const gap = plan.yieldsToRoom ? await waitForQuiet(() => roomSpeaking.current, { maxWaitMs: YIELD_GRACE_MS })
            : plan.breathWaitMs > 0 ? await waitForQuiet(() => roomSpeaking.current, { maxWaitMs: plan.breathWaitMs }) : 0;
        if (plan.yieldsToRoom && roomSpeaking.current) {
            timingLog(`speech dropped after ${gap} ms: someone is talking, the caption stays`);
            timings.delete(job.id);
            return false;
        }
        // Recognition keeps listening while the phone speaks; native echo cancellation removes our own playback.
        // The wearer's translations go to their headphones when connected; the other party's to the phone speaker.
        // Speaker off: the other person's words, translated for you, still reach your headphones but never fall back to the speaker.
        // Listening one way, translations are only ever for the wearer's headphones; only their own reply is said aloud.
        const destination = job.destination === 'reply' ? 'reply' : listen || (job.destination === 'earbuds' && optionsRef.current.speakerAllowed === false) ? 'earbuds-private' : job.destination;
        let route: string | null = null;
        const voices = preference(chosenVoices.current, languageCode(job.language).toLowerCase(), job.gender, cloudVoices.current);
        const yields = plan.yieldsToRoom;
        if (yields) bargeIn.begin();
        try { route = await OfflineSpeechService.speak(job.text, job.language, destination, job.rate ?? 1, voices, cloudVoices.current); }
        finally {
            if (yields) bargeIn.end();
            timingLog(`speech for ${destination} waited ${translated === undefined ? '?' : began - translated} ms, held ${held} ms, gap ${gap} ms, played ${Date.now() - began - held - gap} ms via ${route ?? 'unreported route'}`);
            timings.delete(job.id);
        }
        return route !== 'no headphones';
    }, [timings]);

    const build = useCallback(async () => {
        const selected = { ...optionsRef.current };
        const plan = modePlan(selected.view, selected.selfLanguage, selected.otherLanguage, selected.speakerInput);
        const listen = selected.view === 'listen';
        const speakers = new SpeakerTracker();
        const engines = new EngineRegistry();
        const local = createOnDeviceEngine(() => ({ from: selected.selfLanguage, to: selected.otherLanguage }));
        await local.prepare?.();
        // Hy-MT2 translates committed phrases when its model is installed; ML Kit covers anything it cannot.
        const offline = createLlmEngine(() => ({ from: selected.selfLanguage, to: selected.otherLanguage }), local);
        await offline.prepare?.();
        engines.register(offline);
        // Live captions use ML Kit directly: it is fast enough to retranslate a growing line, which Hy-MT2 is not.
        captionRef.current = local.isReady()
            ? new LiveCaption(async (text, from, to) => (await local.translate({ text, from, to })).text,
                { self: selected.selfLanguage, other: selected.otherLanguage },
                lines => { if (mounted.current) setLive(lines); })
            : null;
        try { engines.select(true); }
        catch { throw new Error('Download the translation packs in Settings before starting a conversation.'); }
        await OfflineSpeechService.prepare(plan.voices);
        // The wearer's taught voice, used in Listen only: two-way routing by voice has not been measured.
        const verifier = new SpeakerVerifier(listen ? await SpeakerProfileService.load() : null);
        settingsLog(`wearer voice ${verifier.enrolled ? 'taught' : listen ? 'not taught: Listen will translate the wearer too' : 'not used in this mode'}`);
        const identify = (embedding: number[]): boolean | null => {
            if (!verifier.enrolled) return null;
            try {
                const wearer = verifier.identify(embedding);
                // A similarity score, never speech: the evidence for setting the match threshold.
                timingLog(`voice match ${verifier.lastScore?.toFixed(2) ?? '?'}: ${wearer === true ? 'wearer' : wearer === false ? 'someone else' : 'unsure'}`);
                return wearer;
            } catch { return null; }
        };
        const events = {
            onEntry: (entry: ConversationEntry) => {
                // Screen entries go into the opted-in recording, so scoring matches what the reader saw.
                if (entry.status === 'complete' && recordingRef.current) {
                    // The voice gender is appended last, so scorers reading the first four fields are unaffected.
                    const value = `${entry.id}|${entry.from}>${entry.to}|${entry.original}|${entry.translated}|${entry.voiceGender ?? ''}`;
                    if (recordedEntries.get(entry.id) !== value) {
                        recordedEntries.set(entry.id, value);
                        void service.recordEvent('entry', value).catch(() => undefined);
                    }
                }
                const published = timings.get(entry.id);
                if (entry.status === 'pending' && published === undefined) timings.set(entry.id, Date.now());
                else if (entry.status !== 'pending' && published !== undefined && !settledTranslations.has(entry.id)) {
                    settledTranslations.add(entry.id);
                    timingLog(`translation ${entry.status} in ${Date.now() - published} ms`);
                    if (entry.status === 'complete') timings.set(entry.id, Date.now()); else timings.delete(entry.id);
                }
                if (!mounted.current) return;
                setEntries(current => {
                    const index = current.findIndex(item => item.id === entry.id);
                    if (index === -1) return [...current, entry];
                    const next = current.slice(); next[index] = entry; return next;
                });
            },
            onError: (message: string) => { if (mounted.current) setError(message); },
            onBacklog: (depth: number) => { if (mounted.current) setBacklog(depth); },
        };
        const session = new ConversationSession(
            {
                selfLanguage: selected.selfLanguage, otherLanguage: selected.otherLanguage,
                preferOffline: true,
                commit: { stabilityMs: 1000, minUnits: 10 }, maxQueueDepth: 4,
                // Silero has already heard the end of the phrase. Holding every sentence for a
                // second join window made 30 of 31 turns slower while joining only one pair.
                stitchMs: 0,
                // A short piece ending in a comma ("Okay,", "妈，") waits to join what follows instead of being its own
                // translation. Its continuation arrived 0.5 to 1.6 s later on the S24; 0.8 s missed most of them.
                // Holding to speak, letting go is the end of the sentence, so nothing waits to be joined.
                shortStitchMs: plan.holdToSpeak ? 0 : 1700,
                listenOnly: plan.direction === 'in',
                speakOnly: plan.direction === 'out',
                pushToTalk: plan.holdToSpeak,
            },
            { engines, speak, identify, track: embedding => speakers.identify(embedding), now: () => Date.now(), report: timingLog },
            events,
        );
        sessionRef.current = session;
        // Pressed while the microphone was still opening: the press counts from now.
        if (heldRef.current) session.hold(true);
        if (!plan.reply) { repliesRef.current = null; return session; }
        const replies = new ReplyTurns({ self: selected.selfLanguage, other: selected.otherLanguage }, { engines, speak, now: () => Date.now(), report: timingLog }, events);
        repliesRef.current = replies;
        return withReplies(session, replies);
    }, [speak, timings, service, recordedEntries, settledTranslations]);
    /** Replying needs the sentence pack and a voice in their language. Without them Listen still starts, and the screen says why. */
    const prepareReply = async (language: string, otherLanguage: string) => {
        const [sentences, voice] = language ? await Promise.all([service.sentenceReady().catch(() => false), OfflineSpeechService.check(otherLanguage).catch(() => null)]) : [false, null];
        const blocked = language ? replyBlocked({ build: RecognitionService.replyCapable(), sentences, voice: Boolean(voice) }, getLanguage(otherLanguage)?.name ?? otherLanguage) : '';
        await service.prepareReply(blocked ? '' : language);
        if (mounted.current) setReplyBlock(blocked);
    };
    const buildRef = useRef(build);
    buildRef.current = build;
    const captureRef = useRef<ConversationCapture | null>(null);
    if (!captureRef.current) captureRef.current = new ConversationCapture({
        // The stored microphone processing is read at each start, so a Settings change applies next time.
        capture: {
            start: async (seconds, callbacks) => {
                const { view, selfLanguage, otherLanguage } = optionsRef.current;
                // Each mode expects its own languages; native keeps sentences in these.
                const plan = modePlan(view, selfLanguage, otherLanguage);
                // Checked alongside the settings, so replying adds nothing to the start.
                const [processing, record, voices, cloud] = await Promise.all([PreferencesService.getMicrophoneProcessing(), PreferencesService.getRecordSessions(), PreferencesService.getChosenVoices(), PreferencesService.getCloudVoices(), prepareReply(plan.reply, otherLanguage)]);
                chosenVoices.current = voices;
                cloudVoices.current = cloud;
                // A chosen neural voice loads its model now, while recognition starts, not on the first line.
                void OfflineSpeechService.warm(Object.values(voices));
                const summary = Object.entries(voices).map(([key, value]) => `${key}=${value}`).join(', ');
                settingsLog(`voices ${summary || 'all automatic'}, cloud voices ${cloud ? 'on' : 'off'}`);
                processingRef.current = processing;
                recordingRef.current = record;
                if (mounted.current) setRecording(record);
                return service.start(seconds, callbacks, processing, record, plan.recogniser, plan.expected);
            },
            stop: () => service.stop(),
        },
        createSession: () => buildRef.current(),
        stopOutput: () => OfflineSpeechService.stop(),
        // Held through start-up on every build: Android only grants a background microphone to a start
        // made while the app is visible. Once listening, Listen lets the display sleep where the build
        // can listen in the background (see onListening); Face to face is read, so it stays held.
        keepAwake: wants => void ScreenAwake.set(wants).then(held => {
            if (!wants) return;
            settingsLog(`display ${held ? 'held on for this session' : 'not held: the screen will sleep and stop listening'}`);
            if (mounted.current) setAwake(held);
        }),
        onActivity: speaking => { roomSpeaking.current = speaking; bargeIn.activity(speaking); },
        onListening: value => {
            if (value && optionsRef.current.view === 'listen') void service.holdsBackground().then(held => {
                if (!held) return;
                settingsLog('listening continues with the screen off');
                void ScreenAwake.set(false);
            });
            if (!value) { replyControl.reset(); roomSpeaking.current = false; bargeIn.reset(); } roomLevel.reset(); if (mounted.current) { setListening(value); setQuiet(false); if (!value) { setBacklog(0); setInput(null); setHearing(''); captionRef.current?.clear(); setLive([]); } }
        },
        onHypothesis: value => {
            // The screen never shows the phone hearing its own playback, or the wearer's reply as someone else's words.
            const text = value.isFinal || replyControl.held || repliesRef.current?.sounding() ? '' : sessionRef.current?.audible(value.text) ?? value.text;
            if (text) captionRef.current?.update(text); else captionRef.current?.clear();
            if (mounted.current) setHearing(text);
        },
        onReply: value => replyControl.answered(repliesRef.current?.hear(value) ?? false),
        onStarting: value => { if (mounted.current) setStarting(value); },
        report: timingLog,
        onError: message => { if (mounted.current) setError(message); },
        onMetrics: value => {
            if (!mounted.current) return;
            if (value.input) setInput({ name: value.input, phoneMicrophone: Boolean(value.phoneMicrophone) });
            setQuiet(roomLevel.update(value.inputDb, value.noiseFloorDb, Date.now()));
        },
    });
    const capture = captureRef.current;

    useEffect(() => {
        mounted.current = true;
        const check = () => void service.ready().then(ready => { if (mounted.current) setAvailable(ready); }).catch(() => { if (mounted.current) setAvailable(false); });
        check();
        const unsubscribe = RecognitionInstallService.onInstalled(check);
        const subscription = AppState.addEventListener('change', state => {
            // Leaving the app takes the finger's release with it.
            if (state !== 'active') replyControl.hold(false);
            // A conversation held by the background listening service carries on; any other capture
            // has already been silenced by Android, so the session ends rather than listen to nothing.
            if (state !== 'active' && !isRequestingPermission()) void service.holdsBackground().then(held => {
                // Whether the session survived leaving the foreground; the evidence the endurance run reads.
                if (capture.active) timingLog(`app ${state}, listening ${held ? 'continues in the background' : 'stops: no background service'}`);
                if (!held) void capture.stop();
            });
            // Android may kill a background app without warning, so nothing waits in memory.
            if (state !== 'active') void transcript.flush();
        });
        return () => { mounted.current = false; unsubscribe(); subscription.remove(); void capture.stop(); void transcript.flush(); };
    }, [capture, service, transcript, replyControl]);

    // The sentence recogniser is loaded when the screen opens, not when Start is pressed.
    useEffect(() => {
        if (available) void RecognitionService.warm(modePlan(options.view, options.selfLanguage, options.otherLanguage).recogniser);
    }, [available, options.view, options.selfLanguage, options.otherLanguage]);

    // The last conversation in this mode and language pair comes back, unless one is already on screen.
    useEffect(() => {
        let wanted = true;
        void transcript.restore(scopeOf(options))
            .then(kept => { if (wanted && mounted.current && kept.length) setEntries(current => current.length ? current : kept); });
        return () => { wanted = false; };
    }, [transcript, options.view, options.selfLanguage, options.otherLanguage]);
    // The scope is read from a ref: only a changed transcript is worth a write.
    useEffect(() => { transcript.update(scopeOf(optionsRef.current), entries); }, [transcript, entries]);

    return {
        entries, listening, starting, error, backlog, available, input, hearing, live, recording, quiet, awake,
        start: () => { setError(''); return capture.start(); },
        held,
        /** Speaker mode's button. The first press opens the microphone; letting go ends the sentence at once. */
        hold: (down: boolean) => {
            if (heldRef.current === down) return;
            heldRef.current = down;
            setHeld(down);
            sessionRef.current?.hold(down);
            if (down && !capture.active) { setError(''); void capture.start(); }
            if (!down) void service.endUtterance();
        },
        reply, replyBlock,
        /** Listen's reply button; only while listening, since there is nothing to reply to before. */
        holdReply: (down: boolean) => {
            if (down && !listening) return;
            // The half-heard line on screen gets no more words while the microphone is the wearer's.
            if (down) { captionRef.current?.clear(); setHearing(''); }
            replyControl.hold(down);
        },
        stop: () => { void transcript.flush(); return capture.stop(); },
        clear: () => { setEntries([]); void transcript.clear(); }, dismissError: () => setError(''),
    };
}
