package com.translater.recognition;

import android.Manifest;
import android.content.pm.PackageManager;
import android.media.AudioDeviceInfo;
import android.media.AudioRecord;
import android.os.SystemClock;
import com.facebook.react.bridge.*;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import com.k2fsa.sherpa.onnx.OnlineRecognizer;
import com.k2fsa.sherpa.onnx.OnlineStream;
import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Local recognition. PCM never crosses the React Native bridge.
 * A conversation (an unbounded run) keeps listening when the app is not in front, through
 * ListeningService; a bounded diagnostic stays foreground-only.
 */
public final class SherpaRecognizerModule extends ReactContextBaseJavaModule implements LifecycleEventListener {
    private final ReactApplicationContext context;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile int generation = 0;
    private volatile boolean foreground = true;
    /** The recording of the running session, when the user opted in; JS adds screen entries to it. */
    private volatile SessionRecorder activeTape;
    /** The run that owns ListeningService, or -1; a superseded run must not end its successor's service. */
    private int serviceToken = -1;
    private volatile String activeId = "";
    private AudioRecord recorder;

    public SherpaRecognizerModule(ReactApplicationContext context) {
        super(context);
        this.context = context;
        context.addLifecycleEventListener(this);
    }
    @Override public String getName() { return "SherpaRecognizer"; }

    /** An inexpensive presence check; a start hashes too, unless the files are as last verified. */
    @ReactMethod public void ready(Promise promise) {
        worker.execute(() -> {
            try { RecognitionModel.verify(context, false); promise.resolve(true); }
            catch (Exception error) { promise.resolve(false); }
        });
    }

    /** Whether the optional sentence model is provisioned; checks file sizes only, never downloads. */
    @ReactMethod public void sentenceReady(Promise promise) {
        worker.execute(() -> promise.resolve(RecognitionModel.locateSentenceModel(context) != null));
    }

    /** Whether the Chinese listening pack is provisioned; checks file sizes only, never downloads. */
    @ReactMethod public void listenReady(Promise promise) {
        worker.execute(() -> promise.resolve(RecognitionModel.locateListenModel(context) != null));
    }

    /** Voice identity is optional and never blocks transcription. */
    @ReactMethod public void speakerReady(Promise promise) {
        worker.execute(() -> promise.resolve(RecognitionModel.locateSpeakerModel(context) != null));
    }

    /** Verify the runtime on hardware without collecting any audio. */
    @ReactMethod public void checkModel(Promise promise) {
        worker.execute(() -> {
            OnlineRecognizer model = null;
            try {
                long began = SystemClock.elapsedRealtime();
                File directory = RecognitionModel.verify(context, true);
                long loadStarted = SystemClock.elapsedRealtime();
                RecognitionModel.rememberVerified(context);
                model = RecognitionModel.load(directory);
                RecognitionMetrics metrics = new RecognitionMetrics(context,
                    SystemClock.elapsedRealtime() - loadStarted, loadStarted - began);
                promise.resolve(metrics.snapshot());
            } catch (Exception | LinkageError error) {
                promise.reject("MODEL_CHECK", "The local recognition model could not load. Check the installed files and runtime.");
            } finally { if (model != null) model.release(); }
        });
    }

    /** Reserve one generation before model loading so Stop also cancels a pending start. */
    /** listen: a SenseVoice language such as "zh" to hear one language only, or "" for two-way conversation. */
    /**
     * seconds: a diagnostic's bounded duration, or 0 to run until stopped. A conversation asks for 0.
     * Bounding it renewed the run on a timer, and each renewal re-hashed and reloaded every model
     * while the room carried on talking; the phone is deaf for that whole gap, at a fixed cadence,
     * for as long as someone listens. Stop, a host pause and a capture failure all end a run of
     * either kind, so the bound was never what limited how long the microphone stayed open.
     */
    /** languages: the conversation's languages as recogniser codes joined by commas, such as "en,ja"; see LanguageGuard. */
    @ReactMethod public synchronized void start(String sessionId, int seconds, String processing, boolean record, String listen, String languages, Promise promise) {
        if (!foreground || context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            promise.reject("PERMISSION", "Keep the app open and allow microphone access."); return;
        }
        if (seconds < 0 || seconds > 600) { promise.reject("DURATION", "Tests must last up to 600 seconds, or 0 to run until stopped."); return; }
        stopCapture();
        final int token = generation;
        activeId = sessionId;
        // Started here, while the app is visible, because Android grants a background microphone no other way.
        if (seconds == 0 && ListeningService.begin(context, this::requestStop)) serviceToken = token;
        else { serviceToken = -1; ListeningService.end(context); }
        worker.execute(() -> run(token, sessionId, seconds, processing, record, listen == null ? "" : listen, languages == null ? "" : languages, promise));
    }

    /** The Chinese listening pack, for Listen in Chinese when no developer candidate replaces it. */
    private File listenPack(File qwen3, String listen) {
        return qwen3 == null && "zh".equals(listen) ? RecognitionModel.locateListenModel(context) : null;
    }

    /** Load the sentence recogniser before Start is pressed; resolves false when there was nothing to load. */
    @ReactMethod public void warm(String listen, Promise promise) {
        worker.execute(() -> {
            try {
                long began = SystemClock.elapsedRealtime();
                File directory = RecognitionModel.locateSentenceModel(context);
                File qwen3 = SentenceModel.locateQwen3(context.getExternalFilesDir("recognition-candidates"));
                boolean loaded = directory != null && SentenceModel.warm(directory, qwen3, listenPack(qwen3, listen), listen == null ? "" : listen);
                if (loaded) android.util.Log.i("TranslaterTiming", "sentence recogniser loaded ahead of Start in " + (SystemClock.elapsedRealtime() - began) + " ms");
                promise.resolve(loaded);
            } catch (RuntimeException | LinkageError error) { promise.resolve(false); }
        });
    }

    /** Model loading, capture and decoding share one worker, with bounded capture duration. */
    private void run(int token, String id, int seconds, String processing, boolean record, String listen, String languages, Promise promise) {
        OnlineRecognizer recognizer = null;
        OnlineStream stream = null;
        AudioRecord capture = null;
        PhoneMicrophone microphone = null;
        ReferenceTrack playback = null;
        SessionRecorder tape = null;
        WavSource testInput = null;
        RollingRecognizer sentences = null;
        final java.util.concurrent.atomic.AtomicInteger sentenceCount = new java.util.concurrent.atomic.AtomicInteger();
        EchoCanceller ownVoice = null;
        ReplyRecognizer reply = null;
        final EnduranceLog stamina = new EnduranceLog();
        boolean resolved = false;
        try {
            if (token != generation) { promise.resolve(false); return; }
            long verifyStart = SystemClock.elapsedRealtime();
            // Hashing 198 MB belongs to the first start after an install, not to every start; see VerifiedStamp.
            boolean hashed = !RecognitionModel.verifiedBefore(context);
            File directory = RecognitionModel.verify(context, hashed);
            if (hashed) RecognitionModel.rememberVerified(context);
            long loadStart = SystemClock.elapsedRealtime();
            if (token != generation) { promise.resolve(false); return; }
            recognizer = RecognitionModel.load(directory);
            stream = recognizer.createStream("");
            // Start-up is timed in three parts (hashing, streaming model, sentence pack) so a slow start names its cause.
            long sentenceStart = SystemClock.elapsedRealtime();
            String sentencePack = "none";
            // Hybrid recognition when the sentence model is provisioned: SenseVoice commits phrases,
            // the streaming model only supplies live partials. Without it, behaviour is unchanged.
            File sentenceDirectory = RecognitionModel.locateSentenceModel(context);
            if (sentenceDirectory != null) {
                try {
                    File candidates = context.getExternalFilesDir("recognition-candidates");
                    File qwen3 = SentenceModel.locateQwen3(candidates);
                    // Listening one way uses the Chinese listening pack when installed; two-way keeps SenseVoice for its language detection and speed.
                    // Chinese only: on soft English across a table FireRed drifted into invented Chinese (67% against SenseVoice's 35%).
                    File fireRed = listenPack(qwen3, listen);
                    float silence = listen.isEmpty() ? RollingRecognizer.CONVERSATION_SILENCE : RollingRecognizer.LISTEN_SILENCE;
                    sentences = RollingRecognizer.load(context.getAssets(), sentenceDirectory, qwen3, fireRed, RecognitionModel.locateSpeakerModel(context), listen, languages, silence, new RollingRecognizer.Listener() {
                        @Override public void onSentence(long segmentId, String text, long spokenFrom, long spokenTo, float pitchHz, int voicedFrames) {
                            sentenceCount.incrementAndGet();
                            emitText(token, id, text, true, false, null, segmentId, new long[] { spokenFrom, spokenTo }, new double[] { pitchHz, voicedFrames });
                            SessionRecorder recording = activeTape;
                            if (recording != null) recording.event("final", text);
                        }
                        @Override public void onSpeaker(long segmentId, float[] embedding) {
                            emitSpeaker(token, id, segmentId, embedding);
                        }
                        @Override public void onActivity(boolean speaking) {
                            WritableMap activity = Arguments.createMap();
                            activity.putBoolean("speaking", speaking);
                            emit(token, id, "recognitionActivity", activity);
                        }
                    });
                    sentencePack = qwen3 != null ? "Qwen3-ASR" : fireRed != null ? "FireRed" : "SenseVoice";
                } catch (RuntimeException | LinkageError error) {
                    sentences = null;
                    android.util.Log.w("TranslaterAudio", "Sentence model could not load; using streaming finals");
                }
            }
            long loaded = SystemClock.elapsedRealtime();
            double loadMs = loaded - loadStart;
            // Durations and a pack name only. The sentence part also covers the voice detector, denoiser and speaker model.
            String startup = "start verify " + (loadStart - verifyStart) + " ms (" + (hashed ? "hashed" : "unchanged, not hashed") + "), streaming load " + (sentenceStart - loadStart)
                + " ms, sentence load " + (loaded - sentenceStart) + " ms (" + sentencePack + ")";
            android.util.Log.i("TranslaterTiming", startup);
            synchronized (this) {
                if (token != generation || !(foreground || ListeningService.active())) { promise.resolve(false); return; }
                if ("file".equals(processing)) {
                    // Developer test input: a pushed WAV replaces the microphone, paced in real time.
                    testInput = WavSource.open(new File(context.getExternalFilesDir("test-input"), "input.wav"));
                } else {
                    microphone = PhoneMicrophone.open(context, processing);
                    recorder = capture = microphone.audio;
                    // Our own reference-based canceller runs for every microphone setting.
                    ownVoice = EchoCanceller.start(16000);
                }
            }
            RecognitionMetrics metrics = new RecognitionMetrics(context, loadMs, loadStart - verifyStart);
            promise.resolve(true);
            resolved = true;
            // After listening has begun, so the reply's own model never delays Start.
            if (sentences != null && !replyLanguage.isEmpty()) activeReply = reply = new ReplyRecognizer(sentenceDirectory, replyLanguage, listen,
                testInput != null ? null : ReplyHeadphones.open(context, PhoneMicrophone.source(processing), action -> emitControl(token, id, action)),
                new ReplyRecognizer.Listener() {
                    @Override public void onReply(String text, long from, long to, float pitchHz, int voicedFrames) { emitReply(token, id, text, from, to, pitchHz, voicedFrames); }
                    @Override public void onDraft(String text) { emit(token, id, "recognitionReplyDraft", RecognitionEvents.reply(text, 0, 0, 0, 0)); }
                    @Override public void onControl(String action) { emitControl(token, id, action); }
                });
            if (reply != null) sentences.others(reply::others);
            short[] input = new short[1600];
            android.media.AudioTimestamp stamp = new android.media.AudioTimestamp();
            long began = SystemClock.elapsedRealtime();
            long reportAt = began;
            String previous = "";
            boolean captioning = true;
            InputGain level = new InputGain(), nearby = null;
            // Content-free diagnostics for logcat: level before gain, gain, and result counts only.
            double levelSum = 0;
            int levelFrames = 0, partials = 0, finals = 0;
            boolean heardSignal = false;
            long fed = 0;
            int reopened = 0;
            File recordings = record ? context.getExternalFilesDir("recordings") : null;
            if (recordings != null) tape = openTape(recordings, processing);
            if (tape != null) tape.event("start", startup);
            if (tape != null && microphone != null) tape.event("microphones", microphone.describe());
            if (tape != null) { playback = new ReferenceTrack(); ReferenceTrack.setActive(playback); }
            while (token == generation && (seconds == 0 || SystemClock.elapsedRealtime() - began < seconds * 1000L)) {
                int count;
                if (testInput != null) {
                    long wait = began + fed * 1000L / 16000 - SystemClock.elapsedRealtime();
                    if (wait > 0) Thread.sleep(wait);
                    count = testInput.read(input);
                    // After the file ends, feed silence so the session keeps listening instead of replaying.
                    if (count <= 0) { java.util.Arrays.fill(input, (short) 0); count = input.length; }
                } else count = microphone.read(input);
                if (token != generation) break;
                boolean unlinked = reply != null && microphone != null && reply.linkClosed();
                if (unlinked || (count <= 0 && reply != null && microphone != null && reopened++ < 5)) {
                    // Opening or losing a headphone microphone can end this recording; Listen must outlive it. Closing
                    // one leaves this recording far quieter (PhoneMicrophone).
                    android.util.Log.w("TranslaterAudio", unlinked ? "Room microphone reopened after the headphones'" : "Room microphone ended, reopening");
                    synchronized (this) {
                        if (token != generation) break;
                        microphone = microphone.reopen(context, processing);
                        recorder = capture = microphone.audio;
                    }
                    // The quiet spell would hold the noise floor down for a minute, and the room's noise would pass for speech.
                    level = new InputGain();
                    continue;
                }
                if (count <= 0) throw new IllegalStateException("CAPTURE_READ");
                long capturedNanos = PhoneMicrophone.captureNanos(microphone, stamp, count);
                fed += count;
                float[] raw = tape == null ? null : toFloat(input, count);
                // The phone's own playback is removed before gain, so it is never amplified into recognition.
                if (ownVoice != null) ownVoice.capture(input, count, capturedNanos);
                // SenseVoice reads the signal before gain better than after it (RollingRecognizer.accept).
                float[] ungained = sentences == null ? null : toFloat(input, count);
                float[] pcm = toFloat(input, count);
                // Held to reply: the audio is the wearer's and the room recogniser hears silence. An open microphone hears
                // the family too, so it gets both. The room's gain is left alone, so a voice at the phone does not turn it down.
                boolean replying = reply != null && reply.take(ungained, count);
                boolean shared = replying && reply.sharesRoom();
                if (!shared) nearby = null;
                if (shared) {
                    System.arraycopy(ungained, 0, pcm, 0, count);
                    if (nearby == null) nearby = new InputGain();
                    nearby.process(pcm, count);
                } else if (replying) { java.util.Arrays.fill(ungained, 0f); java.util.Arrays.fill(pcm, 0f); }
                else level.process(pcm, count);
                if (tape != null) tape.frame(raw, pcm, microphone == null ? null : replying && reply.headphoneAudio() != null ? reply.headphoneAudio() : microphone.second(), playback.fill(capturedNanos, count), count);
                // A recording is capped at half an hour. An unbounded run used to be cut into ten-minute
                // native runs, each with its own file, so rolling over keeps a long sitting fully covered.
                if (tape != null && tape.full()) { closeTape(tape); tape = openTape(recordings, processing); }
                // A working microphone is never digitally silent. The S24 returned -120 dBFS for call
                // capture, and a privacy toggle does the same, so fail visibly instead of listening to nothing.
                if (level.lastRms() >= InputGain.DIGITAL_SILENCE) heardSignal = true;
                else if (!heardSignal && !replying && SystemClock.elapsedRealtime() - began > 3000) throw new IllegalStateException("SILENT_INPUT");
                levelSum += level.lastRms();
                levelFrames++;
                long computeStart = SystemClock.elapsedRealtimeNanos();
                // Listening one way, the streaming model only draws the live caption, and nobody reads it with the
                // app not in front. Two-way keeps it: LanguageGuard judges SenseVoice's language pick from it.
                boolean captions = !replying && (sentences == null || listen.isEmpty() || foreground);
                if (captions != captioning) {
                    android.util.Log.i("TranslaterTiming", captions ? "live captions resumed" : replying ? "live captions paused: replying" : "live captions paused: app not in front");
                    // The stream missed audio while paused, so it starts clean.
                    if (captions) { stream.release(); stream = recognizer.createStream(""); previous = ""; }
                    captioning = captions;
                }
                String text = ""; boolean endpoint = false;
                if (captions) {
                    stream.acceptWaveform(pcm, 16000);
                    while (recognizer.isReady(stream) && token == generation) recognizer.decode(stream);
                    text = recognizer.getResult(stream).getText();
                    endpoint = recognizer.isEndpoint(stream);
                }
                if (sentences != null) { sentences.caption(text); sentences.accept(ungained, pcm, count, shared); }
                metrics.record(count, SystemClock.elapsedRealtimeNanos() - computeStart, !text.isEmpty());
                // In hybrid mode the streaming model's endpoint text is not a final: SenseVoice supplies it.
                if (!text.isEmpty() && (!text.equals(previous) || endpoint) && !(endpoint && sentences != null)) {
                    emitText(token, id, text, endpoint, sentences != null, null, null, null, null);
                    if (endpoint) finals++; else partials++;
                    if (tape != null) tape.event(endpoint ? "final" : "partial", text);
                }
                previous = text;
                if (endpoint) {
                    // A reset stream stopped producing any output for 47 s on a real recording (reproduced on
                    // the desktop bench); a fresh stream per utterance recovered every missing line.
                    stream.release();
                    stream = recognizer.createStream("");
                    previous = "";
                }
                if (SystemClock.elapsedRealtime() - reportAt >= 1000) {
                    WritableMap update = metrics.snapshot();
                    String endurance = stamina.observe(SystemClock.elapsedRealtime() - began, fed, metrics.pssMb(), metrics.peakPssMb(),
                        metrics.thermal(), metrics.battery(), foreground, ListeningService.active(), sentenceCount.get());
                    if (endurance != null) { android.util.Log.i("TranslaterTiming", endurance); if (tape != null) tape.event("endurance", endurance); }
                    AudioDeviceInfo route = capture == null ? null : capture.getRoutedDevice();
                    update.putString("input", testInput != null ? "Test recording" : route == null ? "Unreported" : route.getProductName().toString());
                    update.putBoolean("phoneMicrophone", route != null && route.getType() == AudioDeviceInfo.TYPE_BUILTIN_MIC);
                    update.putDouble("inputGainDb", InputGain.decibels(level.gain()));
                    update.putDouble("noiseFloorDb", InputGain.decibels(level.noiseFloor()));
                    // Mean input level this second. With the noise floor it gives the SNR the microphone really
                    // sees, which decides whether Listen works at all: 12 dB scored 8% and 5 dB scored 75%.
                    update.putDouble("inputDb", InputGain.decibels((float) (levelSum / Math.max(levelFrames, 1))));
                    emit(token, id, "recognitionMetrics", update);
                    String summary = String.format(java.util.Locale.ROOT,
                        "source " + processing + ", input %.0f dBFS, gain +%.0f dB, noise %.0f dBFS, partials %d, finals %d",
                        InputGain.decibels((float) (levelSum / Math.max(levelFrames, 1))),
                        InputGain.decibels(level.gain()), InputGain.decibels(level.noiseFloor()), partials, finals);
                    if ("echo".equals(processing)) summary += ", echo canceller " + (microphone != null && microphone.echoCancelled() ? "on" : "unavailable");
                    if (sentences != null) summary += ", sentences " + sentenceCount.get();
                    if (ownVoice != null) summary += String.format(java.util.Locale.ROOT, ", own voice removed %.0f dB, reference dropped %d", ownVoice.erleDb(), ownVoice.droppedReference());
                    android.util.Log.i("TranslaterAudio", summary + (tape != null ? ", recording" : ""));
                    if (tape != null) tape.event("level", summary);
                    levelSum = 0; levelFrames = 0;
                    reportAt = SystemClock.elapsedRealtime();
                }
            }
            if (token == generation) {
                // Flush only on natural completion; Stop discards provisional audio.
                if (sentences != null) sentences.flush();
                else {
                    stream.acceptWaveform(new float[8000], 16000);
                    stream.inputFinished();
                    while (recognizer.isReady(stream) && token == generation) recognizer.decode(stream);
                    String text = recognizer.getResult(stream).getText();
                    if (!text.isEmpty()) { emitText(token, id, text, true, false, null, null, null, null); if (tape != null) tape.event("final", text); }
                }
                emit(token, id, "recognitionMetrics", metrics.snapshot());
            }
        } catch (Exception | LinkageError error) {
            if (!resolved) promise.reject("RECOGNITION_START", "Could not start local recognition. Verify the model files and microphone permission.");
            else {
                WritableMap result = Arguments.createMap();
                result.putString("error", "SILENT_INPUT".equals(error.getMessage())
                    ? "The microphone is returning silence with the " + processing + " setting. Choose another microphone processing in Settings, or check the phone's microphone access toggle."
                    : "Local recognition stopped. Check the microphone and retry.");
                emit(token, id, "recognitionError", result);
            }
        } finally {
            synchronized (this) {
                if (capture != null) {
                    try { capture.stop(); } catch (Exception ignored) { }
                    microphone.close();
                    if (recorder == capture) recorder = null;
                }
                if (serviceToken == token) { serviceToken = -1; ListeningService.end(context); }
            }
            // Queued sentence decodes finish before the streaming model and stream are freed.
            if (sentences != null) sentences.release();
            if (reply != null) { if (activeReply == reply) activeReply = null; reply.close(); }
            if (stream != null) stream.release();
            if (recognizer != null) recognizer.release();
            String ended = stamina.end();
            if (ended != null) { android.util.Log.i("TranslaterTiming", ended); if (tape != null) tape.event("endurance", ended); }
            if (tape != null) { if (playback != null) tape.event("reference", "late frames " + playback.late()); closeTape(tape); }
            ReferenceTrack.clearActive(playback);
            if (ownVoice != null) ownVoice.close();
            if (testInput != null) try { testInput.close(); } catch (java.io.IOException ignored) { }
            // Startup failure belongs to the promise; an end event could otherwise hide it.
            if (resolved) emit(token, id, "recognitionStopped", Arguments.createMap());
        }
    }

    /** Start a replay recording, or return null: recording can never stop recognition. */
    private SessionRecorder openTape(File recordings, String processing) {
        try {
            boolean room = SessionRecorder.hasRoom(recordings.getUsableSpace());
            if (!room) android.util.Log.w("TranslaterAudio", "Storage low: keeping results without sound");
            SessionRecorder tape = new SessionRecorder(recordings, "session-" + System.currentTimeMillis() + "-" + processing, room);
            activeTape = tape;
            SessionRecorder.setActive(tape);
            return tape;
        } catch (java.io.IOException error) {
            android.util.Log.w("TranslaterAudio", "Replay recording could not start");
            return null;
        }
    }

    /** Finish a recording and stop playback writing to it, whether it filled up or the run ended. */
    private void closeTape(SessionRecorder tape) {
        if (activeTape == tape) activeTape = null;
        SessionRecorder.clearActive(tape);
        tape.close();
    }

    private static float[] toFloat(short[] input, int count) {
        float[] pcm = new float[count];
        for (int index = 0; index < count; index++) pcm[index] = input[index] / 32768.0f;
        return pcm;
    }

    private void emitText(int token, String id, String text, boolean isFinal, boolean live, float[] embedding, Long segmentId, long[] span, double[] pitch) {
        emit(token, id, "recognitionText", RecognitionEvents.text(text, isFinal, live, embedding, segmentId, span, pitch));
    }
    private void emitReply(int token, String id, String text, long from, long to, float pitchHz, int voicedFrames) {
        SessionRecorder tape = activeTape;
        if (tape != null) tape.event("reply", from + "|" + to + "|" + text);
        emit(token, id, "recognitionReply", RecognitionEvents.reply(text, from, to, pitchHz, voicedFrames));
    }
    /** A headphone tap, a time limit, or the microphone a reply is heard by; see ReplyHeadphones and ReplyRecognizer. */
    private void emitControl(int token, String id, String action) {
        android.util.Log.i("TranslaterTiming", "reply control: " + action);
        WritableMap result = Arguments.createMap();
        result.putString("action", action);
        emit(token, id, "recognitionReplyControl", result);
    }
    private void emitSpeaker(int token, String id, long segmentId, float[] embedding) {
        if (embedding != null && embedding.length > 0) emit(token, id, "recognitionSpeaker", RecognitionEvents.speaker(segmentId, embedding));
    }
    private void emit(int token, String id, String name, WritableMap result) {
        if (token != generation || !context.hasActiveReactInstance()) return;
        result.putString("sessionId", id);
        context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit(name, result);
    }
    /** Stop unblocks reads; only the worker releases JNI objects and the recorder. */
    private synchronized void stopCapture() {
        generation++;
        if (recorder != null) try { recorder.stop(); } catch (Exception ignored) { }
    }
    @ReactMethod public void stop(Promise promise) { stopCapture(); promise.resolve(null); }

    /** The recogniser code of the wearer's language for the next start, so Listen can hear replies; "" for no replies. */
    private volatile String replyLanguage = "";
    private volatile ReplyRecognizer activeReply;
    @ReactMethod public void prepareReply(String language, Promise promise) { replyLanguage = language == null ? "" : language; promise.resolve(null); }

    /**
     * A reply starts or ends. Resolves false when no running session can hear one, and after an end only when the
     * headphones can play again; bounded, because playback stays paused until then.
     */
    @ReactMethod public void holdReply(boolean down, Promise promise) {
        ReplyRecognizer reply = activeReply;
        if (reply == null) { promise.resolve(false); return; }
        java.util.concurrent.atomic.AtomicBoolean settled = new java.util.concurrent.atomic.AtomicBoolean();
        Runnable ready = () -> { if (settled.compareAndSet(false, true)) promise.resolve(true); };
        reply.hold(down, ready);
        if (!settled.get()) new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(ready, 2500);
    }

    /** Whether the running capture survives the app leaving the foreground; JavaScript stops the session when not. */
    @ReactMethod public void backgroundCapture(Promise promise) { promise.resolve(ListeningService.active()); }

    /**
     * Stop pressed on the notification. JavaScript owns the session, so it is asked to stop and then
     * stops capture itself; without a JavaScript runtime there is no session to keep in step.
     */
    private void requestStop() {
        if (!context.hasActiveReactInstance()) { stopCapture(); return; }
        WritableMap result = Arguments.createMap();
        result.putString("sessionId", activeId);
        context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit("recognitionStopRequested", result);
    }

    /** Add a line to the opted-in recording, such as a finished screen entry; ignored when not recording. */
    @ReactMethod public void recordEvent(String type, String value, Promise promise) {
        SessionRecorder tape = activeTape;
        if (tape != null && type != null && value != null) tape.event(type, value);
        promise.resolve(null);
    }
    @ReactMethod public void addListener(String name) { } @ReactMethod public void removeListeners(double count) { }
    /** A conversation holding ListeningService keeps its microphone; anything else stops, as Android would silence it. */
    @Override public void onHostPause() { foreground = false; if (!ListeningService.active()) stopCapture(); }
    @Override public void onHostResume() { foreground = true; }
    @Override public void onHostDestroy() { foreground = false; stopCapture(); }
    @Override public void invalidate() {
        context.removeLifecycleEventListener(this); stopCapture(); ListeningService.end(context); worker.shutdown(); super.invalidate();
    }
}
