import { useState, useCallback, useRef, useEffect } from 'react';
import { AppState } from 'react-native';
import { STTService } from '../services/sttService';
import { TranslationQueue } from '../services/translationQueue';
import { languageCode } from '../config/languages';
import { isRequestingPermission } from '../services/permissionService';
import { PreferencesService } from '../services/preferencesService';
import { speakTurn, stopTurnSpeech, unspokenNotice } from '../services/voiceCatalogue';
import { EngineRegistry } from '../services/translationEngine';
import { createOnDeviceEngine } from '../services/engines/onDeviceEngine';
import { createLlmEngine } from '../services/engines/llmEngine';
import { PreviewLine, TypingPreview } from '../services/typingPreview';

/**
 * Typed translation uses the same engines as Listen: Hy-MT2 when installed, ML Kit packs otherwise. Both are
 * offline; the app has no cloud translator, so typing works in airplane mode like the rest of the conversation.
 */
function createEngines(pair: () => { from: string; to: string }) {
    const local = createOnDeviceEngine(pair);
    const offline = createLlmEngine(pair, local);
    const registry = new EngineRegistry();
    registry.register(offline);
    return { registry, local, prepare: async () => { await local.prepare?.(); await offline.prepare?.(); } };
}

export interface TranscriptEntry {
    id: string;
    original: string;
    translated: string;
    detectedLang: string;
    targetLang: string;
    isYou: boolean;
    status: 'pending' | 'complete' | 'failed';
}
interface Options { primaryLang: string; secondaryLang: string; autoSpeak: boolean; silenceWindowMs: number; }
interface Work {
    id: string; text: string; source: string; target: string; isYou: boolean; context: string[];
    /** The typing preview's accurate translation of this exact text, when it has one, so it is not run twice. */
    ready: Promise<string> | null;
}
export type SessionStatus = 'idle' | 'starting' | 'listening' | 'translating' | 'speaking';

/** The previous two lines in the same language, as reference for pronouns and meaning, as in Listen. */
const contextFor = (entries: TranscriptEntry[], from: string, exceptId?: string) =>
    entries.filter(entry => entry.id !== exceptId && entry.detectedLang === languageCode(from)).slice(-2).map(entry => entry.original);

/** Own a session generation so stopped requests can never update the next conversation. */
export function useTranslation(options: Options) {
    const [status, setStatus] = useState<SessionStatus>('idle');
    const [isReady, setIsReady] = useState(false);
    const [isConfigured, setIsConfigured] = useState(false);
    /** True until the first check of the translation packs finishes, so the empty screen does not ask for a download meanwhile. */
    const [checking, setChecking] = useState(true);
    const [error, setError] = useState('');
    const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);
    const transcriptsRef = useRef<TranscriptEntry[]>([]);
    transcriptsRef.current = transcripts;
    const [currentText, setCurrentText] = useState('');
    const [audioLevel, setAudioLevel] = useState(0);
    const [activeSpeaker, setActiveSpeaker] = useState<'you' | 'them' | null>(null);
    const session = useRef(0);
    const busy = useRef(false);
    const recording = useRef(false);
    const mounted = useRef(true);
    const queue = useRef<TranslationQueue<Work> | null>(null);
    /** The typed session still running, so a message sent while the last is translated or read joins its queue. */
    const typed = useRef<{ enqueue: (text: string, existingId?: string, asYou?: boolean) => void; valid: () => boolean } | null>(null);
    const controller = useRef<AbortController | null>(null);
    const optionsRef = useRef(options);
    optionsRef.current = options;
    /** The pair currently selected, read by the engines at every call. */
    const direction = useRef({ from: options.primaryLang, to: options.secondaryLang });
    const engines = useRef(createEngines(() => direction.current)).current;
    /** Whether any engine can translate the selected pair, so typing is offered when packs exist. */
    const canTranslate = useRef(false);
    /** The take turns speakers chosen in Settings and the cloud voices switch, as the conversation modes use them. */
    const turnsVoices = useRef({ self: '', other: '', cloud: false });
    /** Languages already reported as having no voice on this phone, so the notice appears once each. */
    const unspokenTold = useRef(new Set<string>());
    /** The translation of the message still being typed: ML Kit as it changes, the session's engine once it rests. */
    const [preview, setPreview] = useState<PreviewLine | null>(null);
    const [typing] = useState(() => new TypingPreview({
        fast: async (text, from, to) => (await engines.local.translate({ text, from, to })).text,
        accurate: async (text, from, to) => (await engines.registry.select(true).translate({ text, from, to, context: contextFor(transcriptsRef.current, from) })).text,
        onUpdate: line => { if (mounted.current) setPreview(line); },
    }));

    /** Refresh after a pack is installed, and whenever the language pair changes. */
    const refreshConfiguration = useCallback(() => {
        void Promise.all([PreferencesService.getChosenVoices(), PreferencesService.getCloudVoices()]).then(([chosen, cloud]) => {
            turnsVoices.current = { self: chosen['turns:self'] ?? '', other: chosen['turns:other'] ?? '', cloud };
        }).catch(() => { turnsVoices.current = { self: '', other: '', cloud: false }; });
        direction.current = { from: optionsRef.current.primaryLang, to: optionsRef.current.secondaryLang };
        void engines.prepare().then(() => {
            const ready = engines.registry.list().some(engine => engine.isReady());
            canTranslate.current = ready;
            if (mounted.current) { setIsConfigured(ready); setChecking(false); }
        }).catch(() => { if (mounted.current) setChecking(false); });
    }, [engines]);
    useEffect(() => { refreshConfiguration(); }, [options.primaryLang, options.secondaryLang, refreshConfiguration]);

    /** Stop synchronously invalidates work, even when native shutdown is asynchronous. */
    const stop = useCallback(async () => {
        session.current++;
        recording.current = false;
        busy.current = false;
        queue.current?.cancel();
        controller.current?.abort();
        if (mounted.current) {
            setStatus('idle'); setCurrentText(''); setAudioLevel(0); setActiveSpeaker(null);
            setTranscripts(entries => entries.map(entry => entry.status === 'pending' ? { ...entry, status: 'failed' } : entry));
        }
        await Promise.allSettled([STTService.stopListening(), stopTurnSpeech()]);
    }, []);

    useEffect(() => {
        mounted.current = true;
        refreshConfiguration();
        setIsReady(true);
        // A permission dialog briefly pauses the app; only a real departure ends the session.
        const subscription = AppState.addEventListener('change', state => { if (state !== 'active' && !isRequestingPermission()) void stop(); });
        return () => { mounted.current = false; subscription.remove(); typing.clear(); void stop(); };
    }, [refreshConfiguration, stop, typing]);

    /** Establish explicit speaker direction for recognition and synthesis. */
    const begin = useCallback((isYou: boolean) => {
        const current = optionsRef.current;
        const source = isYou ? current.primaryLang : current.secondaryLang;
        const target = isYou ? current.secondaryLang : current.primaryLang;
        if (!canTranslate.current) { setError('Download a translation pack in Settings to translate.'); return null; }
        if (languageCode(source) === languageCode(target)) { setError('Choose two different languages.'); return null; }
        busy.current = true;
        const generation = ++session.current;
        controller.current = new AbortController();
        setError('');
        setActiveSpeaker(isYou ? 'you' : 'them');
        const valid = () => mounted.current && session.current === generation;
        const listen = async () => {
            let accepting = true;
            await STTService.startListening(result => {
                if (!valid() || !recording.current || !accepting) return;
                setCurrentText(result.text);
                if (result.isFinal && result.text.trim()) {
                    accepting = false;
                    void STTService.stopListening();
                    setAudioLevel(0);
                    enqueue(result.text);
                }
            }, level => { if (valid()) setAudioLevel(level); }, failure => {
                if (valid()) { void stop(); setError(failure instanceof Error ? failure.message : 'Speech recognition stopped. Please try again.'); }
            }, source, {
                silenceWindowMs: optionsRef.current.silenceWindowMs,
                // A pause that outlasts the window ends the turn. It is not a failure, so
                // it closes the session quietly rather than raising an alert.
                onSilenceTimeout: () => { if (valid()) { accepting = false; void stop(); } },
            });
            if (valid()) setStatus('listening');
        };
        queue.current = new TranslationQueue<Work>(async item => {
            if (!valid()) return;
            setCurrentText(''); setStatus('translating');
            try {
                direction.current = { from: item.source, to: item.target };
                // A message sent after a pause was already translated by the preview; '' means that run failed.
                const prepared = item.ready ? await item.ready : '';
                const translated = prepared || (await engines.registry.select(true).translate({ text: item.text, from: item.source, to: item.target, signal: controller.current?.signal, context: item.context })).text;
                if (!valid()) return;
                setTranscripts(entries => entries.map(entry => entry.id === item.id ? { ...entry, translated, status: 'complete' } : entry));
                if (optionsRef.current.autoSpeak) {
                    // Said once per language: a silent translation with no reason looks like a fault.
                    const target = languageCode(item.target);
                    if (!unspokenTold.current.has(target)) {
                        const notice = await unspokenNotice(target, turnsVoices.current.cloud);
                        if (notice) { unspokenTold.current.add(target); if (valid()) setError(notice); }
                    }
                    setStatus('speaking');
                    // Your words are read in their voice, and theirs in yours: each translation is in the other language.
                    await speakTurn(translated, languageCode(item.target), item.isYou ? turnsVoices.current.other : turnsVoices.current.self, turnsVoices.current.cloud);
                }
            } catch (failure) {
                if (!valid()) return;
                setTranscripts(entries => entries.map(entry => entry.id === item.id && entry.status !== 'complete' ? { ...entry, status: 'failed' } : entry));
                setError(failure instanceof Error ? failure.message : 'Translation failed. Please try again.');
                recording.current = false;
                await STTService.stopListening();
            } finally {
                if (valid()) {
                    if (recording.current) {
                        try { await listen(); }
                        catch (failure) {
                            if (valid()) { await stop(); setError(failure instanceof Error ? failure.message : 'Could not restart recording.'); }
                        }
                    } else if (!queue.current?.pending) {
                        // Stay busy while typed messages are still queued behind this one.
                        busy.current = false; setStatus('idle'); setActiveSpeaker(null);
                    }
                }
            }
        }, () => { if (valid()) setError('Translation failed. Please try again.'); });

        /** Keep original text before making any network request, including failures. */
        /** A queued typed message may be from the other side, so its direction is taken per message. */
        const enqueue = (text: string, existingId?: string, asYou = isYou) => {
            const from = asYou ? optionsRef.current.primaryLang : optionsRef.current.secondaryLang;
            const into = asYou ? optionsRef.current.secondaryLang : optionsRef.current.primaryLang;
            const id = existingId || generation + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
            const context = contextFor(transcriptsRef.current, from, id);
            const ready = existingId ? null : typing.take(text, from, into);
            if (existingId) setTranscripts(entries => entries.map(entry => entry.id === id ? { ...entry, status: 'pending' } : entry));
            else setTranscripts(entries => [...entries, { id, original: text, translated: '', detectedLang: languageCode(from), targetLang: languageCode(into), isYou: asYou, status: 'pending' }]);
            queue.current?.enqueue({ id, text, source: from, target: into, isYou: asYou, context, ready });
        };
        return { listen, enqueue, valid };
    }, [stop, typing]);

    /** Ignore double taps while permission or a previous request is in progress. */
    const start = useCallback(async (isYou: boolean) => {
        if (busy.current) return;
        const next = begin(isYou);
        if (!next) return;
        recording.current = true; setStatus('starting');
        try { await next.listen(); }
        catch (failure) {
            if (next.valid()) { await stop(); setError(failure instanceof Error ? failure.message : 'Could not start recording.'); }
        }
    }, [begin, stop]);

    /** Typed input uses exactly the same queue and failure recovery as voice input. */
    const translateText = useCallback((text: string, isYou = true, existingId?: string) => {
        if (!text.trim()) return false;
        if (text.length > 5000) { setError('Use a shorter message, up to 5,000 characters.'); return false; }
        // Sending no longer waits for the last message to be read aloud: it queues, and is read in order, as in Listen.
        if (busy.current && !recording.current && typed.current?.valid()) { typed.current.enqueue(text.trim(), existingId, isYou); return true; }
        if (busy.current) return false;
        const next = begin(isYou);
        if (!next) return false;
        typed.current = next;
        recording.current = false; next.enqueue(text.trim(), existingId);
        return true;
    }, [begin]);

    /**
     * Translate the message being typed, without sending it. Sending is unchanged: it adds the line to the
     * transcript and reads it aloud. An empty field, a missing pack or a same-language pair removes the preview.
     */
    const previewDraft = useCallback((text: string, isYou: boolean) => {
        const current = optionsRef.current;
        const from = isYou ? current.primaryLang : current.secondaryLang;
        const into = isYou ? current.secondaryLang : current.primaryLang;
        if (!canTranslate.current || languageCode(from) === languageCode(into) || text.length > 5000) typing.clear();
        else typing.update(text, from, into);
    }, [typing]);

    /** Failed messages keep their original direction if the current pair has changed. */
    const retry = useCallback((entry: TranscriptEntry) => {
        const source = entry.isYou ? optionsRef.current.primaryLang : optionsRef.current.secondaryLang;
        const target = entry.isYou ? optionsRef.current.secondaryLang : optionsRef.current.primaryLang;
        if (languageCode(source) !== entry.detectedLang || languageCode(target) !== entry.targetLang) {
            setError('Restore this message’s language pair before retrying.'); return;
        }
        translateText(entry.original, entry.isYou, entry.id);
    }, [translateText]);

    /** Playback is cancellable and cannot overlap recording. */
    const replay = useCallback(async (entry: TranscriptEntry) => {
        if (busy.current || !entry.translated) return;
        busy.current = true; const generation = ++session.current;
        setStatus('speaking'); setError('');
        try { await speakTurn(entry.translated, entry.targetLang, entry.isYou ? turnsVoices.current.other : turnsVoices.current.self, turnsVoices.current.cloud); }
        catch (failure) { if (generation === session.current) setError(failure instanceof Error ? failure.message : 'Audio could not play.'); }
        finally { if (generation === session.current) { busy.current = false; setStatus('idle'); } }
    }, []);

    return {
        status, isReady, isConfigured, checking, error, transcripts, currentText, preview, audioLevel, activeSpeaker,
        isListening: recording.current, isSpeaking: status === 'speaking', isBusy: status !== 'idle',
        start, stop, translateText, previewDraft, retry, replay, refreshConfiguration,
        clear: () => { if (!busy.current) setTranscripts([]); },
        dismissError: () => setError(''),
        voiceAvailable: STTService.isAvailable(),
    };
}

