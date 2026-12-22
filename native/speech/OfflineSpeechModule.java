package com.translater.speech;

import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

/**
 * Speaks with voices the Android engine declares installed. A voice that needs a network is used only when
 * the caller says the cloud switch is on and the phone is online (VoiceChoicePolicy); otherwise nothing leaves
 * the phone. A neural voice from the app's own pack (NeuralVoices) speaks instead when it is the one asked
 * for; it only makes the file, and when it cannot, the Android engine makes it, so playback is one path.
 *
 * Several utterances can be in flight: the conversation queue speaks to the wearer's headphones and to the
 * phone speaker at the same time. The one engine queues synthesis; PlaybackTurns lets utterances on
 * different devices play together and makes those on the same device take turns. All state, including
 * callbacks from engine and playback threads, is serialized on the main thread.
 */
public final class OfflineSpeechModule extends ReactContextBaseJavaModule {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<Waiting> waiting = new ArrayList<>();
    private TextToSpeech engine;
    private boolean ready;
    private boolean disposed;
    private int generation;
    private int engineAttempt;
    private long sequence;
    private final Map<String, Utterance> active = new HashMap<>();
    private final PlaybackTurns turns = new PlaybackTurns();
    private final NeuralVoices neural;

    private static final class Waiting {
        final Promise promise;
        final Consumer<TextToSpeech> action;
        Waiting(Promise promise, Consumer<TextToSpeech> action) { this.promise = promise; this.action = action; }
    }

    /** One request from JS, from synthesis until its promise settles. */
    private static final class Utterance {
        final String id;
        final Promise promise;
        /** Null for speak(): the engine plays it on the system route with no file. */
        final String destination;
        final String said;
        Runnable timeout;
        android.media.AudioDeviceInfo device;
        boolean reference = true;
        /** Set once it has joined a device's line in PlaybackTurns. */
        String line;
        PcmPlayer pcm;
        android.media.MediaPlayer media;
        String route;
        Utterance(String id, Promise promise, String destination, String said) {
            this.id = id; this.promise = promise; this.destination = destination; this.said = said;
        }
    }

    public OfflineSpeechModule(ReactApplicationContext context) { super(context); neural = new NeuralVoices(context); }
    @Override public String getName() { return "OfflineSpeech"; }

    private void withEngine(Promise promise, Consumer<TextToSpeech> action) {
        main.post(() -> {
            if (disposed) { promise.reject("CLOSED", "Device speech is closed."); return; }
            if (ready) { run(new Waiting(promise, action)); return; }
            waiting.add(new Waiting(promise, action));
            if (engine != null) return;
            int attempt = ++engineAttempt;
            try {
                engine = new TextToSpeech(getReactApplicationContext(), status -> main.post(() -> {
                    if (disposed || attempt != engineAttempt) return;
                    if (status != TextToSpeech.SUCCESS) { failEngine(); return; }
                    ready = true;
                    engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String id) { }
                        @Override public void onDone(String id) { main.post(() -> {
                            Utterance utterance = active.get(id);
                            if (utterance != null && utterance.destination != null) play(utterance); else finish(id, false);
                        }); }
                        @Override public void onError(String id) { main.post(() -> finish(id, true)); }
                        @Override public void onStop(String id, boolean interrupted) { main.post(() -> finish(id, false)); }
                    });
                    VoiceProbe.log(engine);
                    VoiceProbe.render(engine, getReactApplicationContext().getExternalFilesDir(null));
                    List<Waiting> pending = new ArrayList<>(waiting);
                    waiting.clear();
                    for (Waiting item : pending) run(item);
                }));
                main.postDelayed(() -> { if (!ready && attempt == engineAttempt) failEngine(); }, 10000);
            } catch (RuntimeException error) { failEngine(); }
        });
    }

    /** Engine failures must settle readiness rather than leave Start spinning indefinitely. */
    private void failEngine() {
        engineAttempt++;
        ready = false;
        if (engine != null) engine.shutdown();
        engine = null;
        for (Waiting item : waiting) item.promise.reject("ENGINE", "Device speech could not start. Check Android speech settings.");
        waiting.clear();
    }

    private void run(Waiting item) {
        try { item.action.accept(engine); }
        catch (RuntimeException error) { item.promise.reject("VOICE", "The installed voice could not be checked or used."); }
    }

    /** Do not use a network voice or a voice whose data is still awaiting installation. */
    private Voice localVoice(TextToSpeech tts, String tag) { return localVoice(tts, tag, null, false); }

    /**
     * preferred is the voices JS wants, best first (src/config/voiceChoice.ts): the first one installed for this
     * language speaks. cloud is the Settings switch; a voice that needs Google's servers is used only with it on
     * and the phone online. With nothing usable in the list, the phone's first offline voice speaks.
     */
    private Voice localVoice(TextToSpeech tts, String tag, List<String> preferred, boolean cloud) {
        Locale locale = Locale.forLanguageTag(tag.replace('_', '-'));
        if (locale.getLanguage().isEmpty()) return null;
        Set<Voice> voices = tts.getVoices();
        if (voices == null) return null;
        List<Voice> candidates = new ArrayList<>();
        for (Voice voice : voices) {
            Set<String> features = voice.getFeatures();
            if (OfflineVoicePolicy.accepts(locale, voice.getLocale(), voice.isNetworkConnectionRequired(),
                features != null && features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED))) candidates.add(voice);
        }
        candidates.sort(Comparator.comparingInt((Voice voice) -> voice.getLocale().equals(locale) ? 0 : 1)
            .thenComparing(Voice::getName));
        // A preferred voice may be one of Google's cloud voices, which the default path never offers.
        List<Voice> choosable = installedFor(locale, voices);
        List<String> names = new ArrayList<>();
        List<Boolean> needsNetwork = new ArrayList<>();
        for (Voice voice : choosable) { names.add(voice.getName()); needsNetwork.add(voice.isNetworkConnectionRequired()); }
        int picked = VoiceChoicePolicy.choose(names, needsNetwork, preferred, cloud && online());
        if (picked >= 0) return choosable.get(picked);
        return candidates.isEmpty() ? null : candidates.get(0);
    }

    /** Every installed voice that speaks this language, on the phone or in the cloud. */
    private static List<Voice> installedFor(Locale locale, Set<Voice> voices) {
        List<Voice> installed = new ArrayList<>();
        for (Voice voice : voices) {
            Set<String> features = voice.getFeatures();
            if (OfflineVoicePolicy.accepts(locale, voice.getLocale(), false,
                features != null && features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED))) installed.add(voice);
        }
        return installed;
    }

    /** Whether the phone has a usable network right now, which decides if a chosen cloud voice can speak. */
    private boolean online() {
        try {
            android.net.ConnectivityManager manager = (android.net.ConnectivityManager)
                getReactApplicationContext().getSystemService(android.content.Context.CONNECTIVITY_SERVICE);
            if (manager == null) return false;
            android.net.NetworkCapabilities capabilities = manager.getNetworkCapabilities(manager.getActiveNetwork());
            return capabilities != null && capabilities.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (RuntimeException error) { return false; }
    }

    /** Querying readiness neither speaks nor requests a voice download. */
    @ReactMethod public void check(String locale, Promise promise) {
        withEngine(promise, tts -> {
            Voice voice = localVoice(tts, locale);
            promise.resolve(voice == null ? null : voice.getName());
        });
    }

    /**
     * The voices Settings can offer for a language: only ones that are installed, each marked with whether it
     * needs Google's servers. Expo's list cannot say either, so a picker built on it offered voices that never spoke.
     */
    @ReactMethod public void voices(String locale, Promise promise) {
        withEngine(promise, tts -> {
            com.facebook.react.bridge.WritableArray result = com.facebook.react.bridge.Arguments.createArray();
            Locale wanted = Locale.forLanguageTag(locale.replace('_', '-'));
            Set<Voice> all = tts.getVoices();
            if (all != null && !wanted.getLanguage().isEmpty()) {
                for (Voice voice : installedFor(wanted, all)) {
                    com.facebook.react.bridge.WritableMap entry = com.facebook.react.bridge.Arguments.createMap();
                    entry.putString("id", voice.getName());
                    entry.putBoolean("network", voice.isNetworkConnectionRequired());
                    result.pushMap(entry);
                }
                // The app's own neural voices, listed with the phone's so one picker offers both.
                for (String id : neural.installed(wanted.getLanguage())) {
                    com.facebook.react.bridge.WritableMap entry = com.facebook.react.bridge.Arguments.createMap();
                    entry.putString("id", id);
                    entry.putBoolean("network", false);
                    result.pushMap(entry);
                }
            }
            promise.resolve(result);
        });
    }

    /** Shared checks for speak() and speakTo(); null when the promise has already been settled. */
    private Voice acceptedVoice(TextToSpeech tts, String text, String locale, Promise promise) {
        return acceptedVoice(tts, text, locale, null, false, promise);
    }

    private Voice acceptedVoice(TextToSpeech tts, String text, String locale, List<String> preferred, boolean cloud, Promise promise) {
        if (text.length() > TextToSpeech.getMaxSpeechInputLength()) {
            promise.reject("LENGTH", "This translation is too long to read aloud."); return null;
        }
        Voice voice = localVoice(tts, locale, preferred, cloud);
        if (voice == null || tts.setVoice(voice) != TextToSpeech.SUCCESS) {
            promise.reject("MISSING_VOICE", "Install an offline voice in Android speech settings. The translated text is still available.");
            return null;
        }
        // Never allow an engine to substitute a default voice after selection.
        Voice selected = tts.getVoice();
        if (selected == null || !selected.equals(voice)) {
            promise.reject("VOICE", "The speech engine did not select the installed offline voice."); return null;
        }
        return voice;
    }

    /** Whether a system-route utterance from speak() is in flight; it flushes the engine, so nothing may share it. */
    private boolean systemRouteActive() {
        for (Utterance utterance : active.values()) if (utterance.destination == null) return true;
        return false;
    }

    private Utterance begin(String id, Promise promise, String destination, String said) {
        Utterance utterance = new Utterance(id, promise, destination, said);
        active.put(id, utterance);
        // An open microphone can hold a headphone line for minutes; that is not a line that got stuck.
        utterance.timeout = () -> { if (PcmPlayer.holding()) main.postDelayed(utterance.timeout, 120000); else finish(id, true); };
        main.postDelayed(utterance.timeout, 120000);
        return utterance;
    }

    /** Recheck at playback time; a removed voice must never select the network default. */
    @ReactMethod public void speak(String text, String locale, Promise promise) {
        main.post(() -> {
            int requestGeneration = generation;
            withEngine(promise, tts -> {
                if (requestGeneration != generation) { promise.resolve(null); return; }
                if (text == null || text.trim().isEmpty()) { promise.resolve(null); return; }
                if (!active.isEmpty()) { promise.reject("BUSY", "Device speech is already playing."); return; }
                if (acceptedVoice(tts, text, locale, promise) == null) return;
                String id = "offline-" + (++sequence);
                begin(id, promise, null, locale + "|" + text);
                try {
                    if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) finish(id, true);
                } catch (RuntimeException error) { finish(id, true); }
            });
        });
    }

    /**
     * Speak on a destination: "earbuds" for the wearer (headphones when connected, otherwise the
     * speaker), "earbuds-private" (headphones only), "speaker" for the other party or "reply" (Listen, phone speaker). The same
     * installed-voice checks as speak() apply; the utterance is synthesised to a file and played with a
     * preferred output device, because the speech engine itself can only follow the system route.
     * voices is who should speak, best first, and cloud whether Google's servers may make the voice.
     * Resolves with the route Android used when playback ends.
     */
    @ReactMethod public void speakTo(String text, String locale, String destination, double rate, com.facebook.react.bridge.ReadableArray voices, boolean cloud, Promise promise) {
        List<String> preferred = new ArrayList<>();
        if (voices != null) for (int index = 0; index < voices.size(); index++) {
            if (voices.getType(index) == com.facebook.react.bridge.ReadableType.String) preferred.add(voices.getString(index));
        }
        main.post(() -> {
            int requestGeneration = generation;
            withEngine(promise, tts -> {
                if (requestGeneration != generation) { promise.resolve(null); return; }
                if (text == null || text.trim().isEmpty()) { promise.resolve(null); return; }
                if (systemRouteActive()) { promise.reject("BUSY", "Device speech is already playing."); return; }
                String id = "offline-" + (++sequence);
                String language = Locale.forLanguageTag(locale.replace('_', '-')).getLanguage();
                String own = NeuralVoicePolicy.choose(preferred, neural.installed(language));
                if (own == null) { synthesise(tts, id, text, locale, destination, rate, preferred, cloud, promise); return; }
                android.util.Log.i("TranslaterTiming", "speech voice " + own + " on the phone");
                begin(id, promise, destination == null ? "" : destination, locale + "|" + text);
                neural.synthesise(own, text, (float) rate, fileFor(id), spoken -> main.post(() -> {
                    Utterance utterance = active.get(id);
                    // Stopped while it was being made: finish() has already settled it and removed the file.
                    if (utterance == null) { fileFor(id).delete(); return; }
                    if (spoken) { play(utterance); return; }
                    // The neural voice could not say this line; the phone's voice says it under the same id.
                    active.remove(id);
                    main.removeCallbacks(utterance.timeout);
                    if (requestGeneration != generation || disposed || engine == null) { promise.resolve(null); return; }
                    synthesise(engine, id, text, locale, destination, rate, preferred, cloud, promise);
                }));
            });
        });
    }

    /** The Android engine makes the file; its progress listener plays it when done. Main thread. */
    private void synthesise(TextToSpeech tts, String id, String text, String locale, String destination, double rate, List<String> preferred, boolean cloud, Promise promise) {
        Voice chosen = acceptedVoice(tts, text, locale, preferred, cloud, promise);
        if (chosen == null) return;
        // Where the voice was made is reported per utterance, apart from recognition and translation.
        android.util.Log.i("TranslaterTiming", "speech voice " + chosen.getName() + (chosen.isNetworkConnectionRequired() ? " in the cloud" : " on the phone"));
        begin(id, promise, destination == null ? "" : destination, locale + "|" + text);
        // Voice and rate are captured per request, so a queued synthesis keeps its own pace.
        tts.setSpeechRate((float) Math.max(0.5, Math.min(2.0, rate)));
        try {
            if (tts.synthesizeToFile(text, new android.os.Bundle(), fileFor(id), id) != TextToSpeech.SUCCESS) finish(id, true);
        } catch (RuntimeException error) { finish(id, true); }
    }

    /** The installed neural voice IDs, for the Settings row; empty until the pack has been downloaded. */
    @ReactMethod public void neuralVoices(Promise promise) {
        com.facebook.react.bridge.WritableArray result = com.facebook.react.bridge.Arguments.createArray();
        for (String id : neural.installed(null)) result.pushString(id);
        promise.resolve(result);
    }

    /** Load the models behind any neural voices in this list before the first line needs them. Never downloads. */
    @ReactMethod public void warm(com.facebook.react.bridge.ReadableArray voices, Promise promise) {
        List<String> wanted = new ArrayList<>();
        List<String> installed = neural.installed(null);
        if (voices != null) for (int index = 0; index < voices.size(); index++) {
            if (voices.getType(index) != com.facebook.react.bridge.ReadableType.String) continue;
            String id = voices.getString(index);
            if (NeuralVoicePolicy.isNeural(id) && installed.contains(id)) wanted.add(id);
        }
        if (!wanted.isEmpty()) neural.warm(wanted);
        promise.resolve(wanted.size());
    }

    private java.io.File fileFor(String id) {
        return new java.io.File(getReactApplicationContext().getCacheDir(), "utterance-" + id + ".wav");
    }

    /** Synthesis is done: choose the output, then play now or wait for that device to be free. */
    private void play(Utterance utterance) {
        String id = utterance.id;
        try {
            android.media.AudioManager audio = (android.media.AudioManager) getReactApplicationContext().getSystemService(android.content.Context.AUDIO_SERVICE);
            android.media.AudioDeviceInfo[] outputs = audio.getDevices(android.media.AudioManager.GET_DEVICES_OUTPUTS);
            int[] types = new int[outputs.length];
            for (int index = 0; index < outputs.length; index++) types[index] = outputs[index].getType();
            int chosen = OutputRoutePolicy.choose(types, utterance.destination);
            if (chosen == OutputRoutePolicy.NONE) {
                // Speaker switched off and no headphones: the translation stays on screen.
                utterance.route = "no headphones";
                mark("start|" + id + "|" + utterance.said);
                mark("end|" + id + "|no headphones");
                finish(id, false);
                return;
            }
            utterance.device = chosen >= 0 ? outputs[chosen] : null;
            utterance.reference = chosen < 0 || OutputRoutePolicy.feedsEchoReference(types[chosen], utterance.destination);
            utterance.line = chosen >= 0 ? "device-" + outputs[chosen].getId() : "system";
            if (turns.request(utterance.line, id)) start(utterance);
        } catch (Exception error) {
            finish(id, true);
        }
    }

    /** Its device is free: play the synthesised file. */
    private void start(Utterance utterance) {
        String id = utterance.id;
        java.io.File file = fileFor(id);
        // Replay recordings mark playback, so echo of the phone's own voice can be told from people afterwards.
        mark("start|" + id + "|" + utterance.said);
        try {
            // AudioTrack playback lets the echo canceller receive exactly what the speaker plays.
            PcmPlayer direct = PcmPlayer.start(file, utterance.device, utterance.reference, OutputRoutePolicy.REPLY.equals(utterance.destination), (failed, route) -> main.post(() -> {
                if (route != null) utterance.route = route;
                mark("end|" + id + (failed ? "|failed" : ""));
                finish(id, failed);
            }));
            if (direct != null) { utterance.pcm = direct; return; }
            android.media.MediaPlayer media = new android.media.MediaPlayer();
            utterance.media = media;
            media.setAudioAttributes(new android.media.AudioAttributes.Builder()
                .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
                .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH).build());
            media.setDataSource(file.getPath());
            if (utterance.device != null) media.setPreferredDevice(utterance.device);
            media.setOnCompletionListener(done -> main.post(() -> { noteRoute(utterance, done); mark("end|" + id); finish(id, false); }));
            media.setOnErrorListener((failed, what, extra) -> { main.post(() -> finish(id, true)); return true; });
            media.prepare();
            media.start();
            noteRoute(utterance, media);
        } catch (Exception error) {
            finish(id, true);
        }
    }

    private static void mark(String value) {
        com.translater.recognition.SessionRecorder recording = com.translater.recognition.SessionRecorder.active();
        if (recording != null) recording.event("playback", value);
    }

    private static void noteRoute(Utterance utterance, android.media.MediaPlayer media) {
        try {
            android.media.AudioDeviceInfo routed = media.getRoutedDevice();
            if (routed != null) utterance.route = OutputRoutePolicy.describe(routed.getType());
        } catch (IllegalStateException ignored) { }
    }

    private static void release(Utterance utterance) {
        if (utterance.pcm != null) { utterance.pcm.stop(); utterance.pcm = null; }
        if (utterance.media == null) return;
        try { utterance.media.stop(); } catch (IllegalStateException ignored) { }
        utterance.media.release();
        utterance.media = null;
    }

    /** Settle one utterance and hand its device to the next in line. Late callbacks for a settled id do nothing. */
    private void finish(String id, boolean failed) {
        Utterance utterance = active.remove(id);
        if (utterance == null) return;
        release(utterance);
        fileFor(id).delete();
        if (utterance.timeout != null) main.removeCallbacks(utterance.timeout);
        String next = utterance.line == null ? null : turns.release(id);
        if (failed) utterance.promise.reject("PLAYBACK", "Offline audio could not play. The translated text is still available.");
        else utterance.promise.resolve(utterance.route);
        Utterance following = next == null ? null : active.get(next);
        if (following != null) start(following);
    }

    /** Settle everything without letting a waiting utterance start. */
    private void finishAll() {
        turns.clear();
        for (String id : new ArrayList<>(active.keySet())) {
            Utterance utterance = active.get(id);
            if (utterance != null) utterance.line = null;
            finish(id, false);
        }
    }

    /** Pause "all" lines or those in the "headphones" where they are, or carry on from there with "none": the wearer is replying (PcmPlayer.hold). */
    // shortcut: a line on the MediaPlayer path (a WAV that is not 16-bit PCM) is not paused; none has been seen on the S24.
    @ReactMethod public void holdPlayback(String held, Promise promise) { PcmPlayer.hold(held); promise.resolve(null); }

    /** Stop is also a barrier for requests still waiting for the Android engine to bind. */
    @ReactMethod public void stop(Promise promise) {
        main.post(() -> {
            generation++;
            PcmPlayer.hold("none");
            finishAll();
            if (engine != null && ready) engine.stop();
            promise.resolve(null);
        });
    }

    /** Leave voice installation to the visible Android settings flow. */
    @ReactMethod public void openSettings(Promise promise) {
        try {
            Intent intent = new Intent("com.android.settings.TTS_SETTINGS");
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getReactApplicationContext().startActivity(intent);
            promise.resolve(null);
        } catch (RuntimeException error) {
            promise.reject("SETTINGS", "Open Text-to-speech settings from your phone's Settings app.");
        }
    }

    @Override public void invalidate() {
        main.post(() -> {
            disposed = true;
            generation++;
            finishAll();
            failEngine();
            neural.close();
        });
        super.invalidate();
    }
}
