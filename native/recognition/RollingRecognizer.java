package com.translater.recognition;

import android.content.res.AssetManager;
import com.k2fsa.sherpa.onnx.DenoisedAudio;
import com.k2fsa.sherpa.onnx.OfflineModelConfig;
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserGtcrnModelConfig;
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserModelConfig;
import com.k2fsa.sherpa.onnx.OnlineSpeechDenoiser;
import com.k2fsa.sherpa.onnx.OnlineSpeechDenoiserConfig;
import com.k2fsa.sherpa.onnx.OfflineQwen3AsrModelConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizerResult;
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig;
import com.k2fsa.sherpa.onnx.OnlineStream;
import com.k2fsa.sherpa.onnx.SileroVadModelConfig;
import com.k2fsa.sherpa.onnx.SpeakerEmbeddingExtractor;
import com.k2fsa.sherpa.onnx.SpeakerEmbeddingExtractorConfig;
import com.k2fsa.sherpa.onnx.Vad;
import com.k2fsa.sherpa.onnx.VadModelConfig;
import java.io.File;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Committed text while people are still talking. Silero VAD bounds an utterance; while it lasts,
 * SenseVoice re-decodes the utterance so far every STEP of audio, and RollingCommit releases the words
 * consecutive decodes agree on, clause by clause. Waiting for a pause before decoding put translations
 * 2 to 4 s behind speech and split sentences at every breath (docs/FLUID_INTERPRETATION.md);
 * scripts/rolling-recognition.py is the desktop reference for this behaviour.
 *
 * Silero hears a GTCRN-denoised copy of the audio; the recogniser always decodes the original. On soft,
 * reverberant speech with room noise, Silero alone found 35% of speech and the rolling score was 84%;
 * with the denoised copy, a 0.3 s pause ending an utterance and an 8 s window it was 34%, what the
 * recogniser scores with perfect cuts. Recognising denoised audio was worse, so it is detection only.
 *
 * Threading: accept() and flush() run on the capture thread, which alone feeds the VAD. Decoding runs
 * on one background thread, one decode at a time; a step that arrives while one is queued is skipped,
 * so decoding never falls behind itself. The audio buffer and the open utterance are guarded by this.
 *
 * The sentence recogniser outlives a run. Loading FireRed measured 3.8 to 4.0 s of every start on the
 * S24, 83% of a second start, so release() hands it to a one-slot cache and the next load() or warm()
 * with the same model takes it back. It holds no state between decodes (each decode has its own
 * stream), and at most one owner has it at a time. The voice detector, denoiser and speaker model do
 * carry state and are small, so they are still made fresh for every run.
 * shortcut: the kept recogniser is only freed by loading a different one or the process ending, so
 * it holds its memory while the app idles. Upgrade to freeing it under memory pressure if Android is
 * seen killing the app in the background more often.
 */
public final class RollingRecognizer {
    public interface Listener {
        /** A committed clause; spokenFrom and spokenTo are the wall-clock ms its words were heard. */
        /** pitchHz and voicedFrames are PitchGender's estimate for the clause's audio. */
        void onSentence(long segmentId, String text, long spokenFrom, long spokenTo, float pitchHz, int voicedFrames);
        void onSpeaker(long segmentId, float[] embedding);
        /** Someone started or stopped talking; playback waits for a gap so it does not mask them. */
        void onActivity(boolean speaking);
    }

    static final int RATE = 16000;
    private static final int STEP = RATE / 2;
    /** The VAD confirms speech a few hundred ms after it starts. */
    private static final int ONSET_PAD = RATE * 3 / 5;
    /** Audio kept for the open window and voiceprints; VAD caps an utterance at 30 s. */
    private static final int KEEP = RATE * 32;
    /**
     * Talk with no 0.3 s pause is finished and restarted after this long: a long window of several voices
     * and languages decoded worse than short ones (casual script 28% with 30 s, 6% with 8 s).
     */
    private static final int MAX_WINDOW = RATE * 8;

    private final Vad vad;
    /** Null when the model is missing; Silero then hears the raw audio. Capture thread only. */
    private final OnlineSpeechDenoiser denoiser;
    private final OfflineRecognizer recognizer;
    /** Which model the recogniser is, so release() can keep it for the next run that wants the same one. */
    private final String modelKey;
    private static OfflineRecognizer kept;
    private static String keptKey = "";
    private final SpeakerEmbeddingExtractor speakers;
    private final Listener listener;
    private final ExecutorService decoder = Executors.newSingleThreadExecutor();
    private final ExecutorService speakerDecoder = Executors.newSingleThreadExecutor();
    private final AtomicLong sequence = new AtomicLong();
    private final AtomicInteger queuedSteps = new AtomicInteger();

    private static final class Utterance {
        long windowStart;
        final RollingCommit commit = new RollingCommit();
    }

    private final float[] buffer = new float[KEEP * 2];
    private long bufferStart;
    private long fed;
    private long fedAtMs;
    private Utterance open;

    private boolean speaking;
    private long nextStep;
    private long utteranceStart;
    /** Wall-clock ms when the streaming captions last showed Chinese characters; see LanguageGuard. */
    private volatile long lastHanCaptionMs = Long.MIN_VALUE;
    /** The conversation's languages as recogniser codes joined by commas; see LanguageGuard. Set once in load(). */
    private String expected = "";

    /**
     * Decode each utterance once, when detection ends it or MAX_WINDOW cuts it, instead of re-decoding every STEP.
     * For a slow recogniser rolling agreement only builds a backlog: FireRedASR2 AED at the S24's decode speed
     * finished lines a median 3.1 s late rolling and 2.2 s decoding once, with the same accuracy (24% across
     * the table). SenseVoice is fast enough that rolling costs nothing and keeps the worst case short.
     */
    private final boolean finishOnly;

    /**
     * Longest utterance before it is cut and decoded. Decoding once per utterance waits for this when nobody
     * pauses, and in a live S24 room an 8 s window made FireRed entries merge two or three speakers and finish
     * a median 6.4 s late. At the phone's decode speed (desktop replay of that room recording), FireRed with a
     * 0.5 s pause: 8 s window 15% finished at a 90th percentile of 7.0 s, 6 s 19% at 5.4 s, 4 s 15% at 2.2 s.
     */
    private static final int FINISH_ONLY_WINDOW = RATE * 4;
    private final int maxWindow;

    private RollingRecognizer(Vad vad, OnlineSpeechDenoiser denoiser, OfflineRecognizer recognizer, String modelKey, SpeakerEmbeddingExtractor speakers, boolean finishOnly, Listener listener) {
        this.modelKey = modelKey;
        this.finishOnly = finishOnly;
        this.maxWindow = finishOnly ? FINISH_ONLY_WINDOW : MAX_WINDOW;
        this.vad = vad;
        this.denoiser = denoiser;
        this.recognizer = recognizer;
        this.speakers = speakers;
        this.listener = listener;
    }

    /** Developer-only candidate: Qwen3-ASR files pushed to external files/recognition-candidates/qwen3-asr replace SenseVoice. */
    public static File locateQwen3(File externalCandidates) {
        File directory = externalCandidates == null ? null : new File(externalCandidates, "qwen3-asr");
        return directory != null && new File(directory, "decoder.int8.onnx").isFile() ? directory : null;
    }

    /**
     * Pause that ends an utterance. In two-language conversation everyday turns are 0.2 to 0.4 s apart and
     * 0.8 s merged speakers of different languages into one window, so 0.3 s. Listening one way, merging
     * neighbouring speakers of one language costs less and cutting mid-phrase costs more. On family-zh
     * across the table (scripts/score-latency.py): 0.3 s scored 44% with lines finished at a 90th percentile
     * of 0.0 s, 0.5 s 38% at +0.2 s, 0.7 s 36% at +0.5 s, and 1.0 s 44% at +1.5 s with lines lost. 0.7 s
     * also merged two speakers into one translated entry in a live room, so Listen takes 0.5 s.
     */
    public static final float CONVERSATION_SILENCE = 0.3f;
    public static final float LISTEN_SILENCE = 0.5f;

    /** language: SenseVoice language such as "zh" to listen one way, or "" to detect per decode. */
    /** fireRed: the Chinese listening pack (RecognitionModel.locateListenModel), decoded once per utterance instead of SenseVoice. */
    /** expected: the conversation's languages as recogniser codes joined by commas, which LanguageGuard always keeps. */
    public static RollingRecognizer load(AssetManager assets, File directory, File qwen3, File fireRed, File speakerModel, String language, String expected, float minSilence, Listener listener) {
        SileroVadModelConfig silero = new SileroVadModelConfig();
        silero.setModel(new File(directory, "silero_vad.onnx").getPath());
        silero.setThreshold(0.5f);
        silero.setMinSilenceDuration(minSilence);
        silero.setMinSpeechDuration(0.25f);
        silero.setWindowSize(512);
        silero.setMaxSpeechDuration(30f);
        VadModelConfig vadConfig = new VadModelConfig();
        vadConfig.setSileroVadModelConfig(silero);
        vadConfig.setSampleRate(RATE);
        vadConfig.setNumThreads(1);
        vadConfig.setProvider("cpu");
        Vad vad = new Vad(null, vadConfig);
        try {
            SpeakerEmbeddingExtractor speakers = speakerModel == null ? null : new SpeakerEmbeddingExtractor(null,
                new SpeakerEmbeddingExtractorConfig(speakerModel.getPath(), 1, false, "cpu"));
            String key = modelKey(directory, qwen3, fireRed, language);
            RollingRecognizer loaded = new RollingRecognizer(vad, denoiser(assets), recogniser(key, directory, qwen3, fireRed, language), key, speakers, qwen3 != null || fireRed != null, listener);
            loaded.expected = expected == null ? "" : expected;
            return loaded;
        } catch (RuntimeException | LinkageError error) {
            vad.release();
            throw error;
        }
    }

    /**
     * Load the sentence recogniser ahead of Start, as the translator is, so the first start does not
     * wait for it. Returns false when it was already loaded. Call on the thread that runs load().
     */
    public static boolean warm(File directory, File qwen3, File fireRed, String language) {
        String key = modelKey(directory, qwen3, fireRed, language);
        synchronized (RollingRecognizer.class) { if (kept != null && key.equals(keptKey)) return false; }
        keep(key, recogniser(key, directory, qwen3, fireRed, language));
        return true;
    }

    /** The model's files and settings; a reinstalled or different pack is a different recogniser. */
    private static String modelKey(File directory, File qwen3, File fireRed, String language) {
        File model = qwen3 != null ? new File(qwen3, "encoder.int8.onnx") : fireRed != null ? new File(fireRed, "encoder.int8.onnx") : new File(directory, "model.int8.onnx");
        String settings = qwen3 != null || fireRed != null ? "" : language == null ? "" : language;
        return model.getPath() + "|" + model.length() + "|" + model.lastModified() + "|" + settings;
    }

    private static synchronized OfflineRecognizer take(String key) {
        if (kept == null) return null;
        OfflineRecognizer found = kept;
        kept = null;
        if (key.equals(keptKey)) return found;
        // A different model is wanted: free this one first, so two are never in memory together.
        found.release();
        return null;
    }

    private static synchronized void keep(String key, OfflineRecognizer recognizer) {
        if (kept != null) kept.release();
        kept = recognizer;
        keptKey = key;
    }

    private static OfflineRecognizer recogniser(String key, File directory, File qwen3, File fireRed, String language) {
        OfflineRecognizer ready = take(key);
        if (ready != null) { android.util.Log.i("TranslaterTiming", "rolling recogniser: already loaded, reused"); return ready; }
        {
            OfflineModelConfig model = new OfflineModelConfig();
            if (qwen3 != null) {
                OfflineQwen3AsrModelConfig candidate = new OfflineQwen3AsrModelConfig();
                candidate.setConvFrontend(new File(qwen3, "conv_frontend.onnx").getPath());
                candidate.setEncoder(new File(qwen3, "encoder.int8.onnx").getPath());
                candidate.setDecoder(new File(qwen3, "decoder.int8.onnx").getPath());
                candidate.setTokenizer(new File(qwen3, "tokenizer").getPath());
                model.setQwen3Asr(candidate);
                android.util.Log.i("TranslaterTiming", "rolling recogniser: Qwen3-ASR candidate");
            } else if (fireRed != null) {
                com.k2fsa.sherpa.onnx.OfflineFireRedAsrModelConfig candidate = new com.k2fsa.sherpa.onnx.OfflineFireRedAsrModelConfig();
                candidate.setEncoder(new File(fireRed, "encoder.int8.onnx").getPath());
                candidate.setDecoder(new File(fireRed, "decoder.int8.onnx").getPath());
                model.setFireRedAsr(candidate);
                model.setTokens(new File(fireRed, "tokens.txt").getPath());
                android.util.Log.i("TranslaterTiming", "rolling recogniser: FireRedASR2 AED listening pack");
            } else {
                OfflineSenseVoiceModelConfig senseVoice = new OfflineSenseVoiceModelConfig();
                senseVoice.setModel(new File(directory, "model.int8.onnx").getPath());
                // Fixed at load: sherpa-onnx (checked on 1.13.7) cannot change SenseVoice's language at runtime.
                senseVoice.setLanguage(language == null ? "" : language);
                senseVoice.setUseInverseTextNormalization(true);
                model.setSenseVoice(senseVoice);
                model.setTokens(new File(directory, "tokens.txt").getPath());
            }
            model.setNumThreads(2);
            model.setProvider("cpu");
            OfflineRecognizerConfig config = new OfflineRecognizerConfig();
            config.setModelConfig(model);
            config.setDecodingMethod("greedy_search");
            return new OfflineRecognizer(null, config);
        }
    }

    private static OnlineSpeechDenoiser denoiser(AssetManager assets) {
        if (assets == null) return null;
        try {
            OfflineSpeechDenoiserModelConfig model = new OfflineSpeechDenoiserModelConfig();
            model.setGtcrn(new OfflineSpeechDenoiserGtcrnModelConfig("gtcrn_simple.onnx"));
            model.setNumThreads(1);
            model.setProvider("cpu");
            return new OnlineSpeechDenoiser(assets, new OnlineSpeechDenoiserConfig(model));
        } catch (RuntimeException | LinkageError error) {
            android.util.Log.w("TranslaterAudio", "Speech denoiser unavailable; voice detection hears raw audio");
            return null;
        }
    }

    /** Capture thread: the streaming model's caption for the same audio, used to judge SenseVoice's language pick. */
    public void caption(String text) {
        if (LanguageGuard.hasHan(text)) lastHanCaptionMs = System.currentTimeMillis();
    }

    /**
     * Capture thread. recognise is the audio before digital gain; detect is the gained audio the streaming
     * model also receives. InputGain steps every 100 ms, and SenseVoice read the stepped signal worse: on
     * family-zh across the table, recognising gained audio scored 42% and ungained 35-36%, while SenseVoice
     * barely cared about level (38% at -20 dB). Detection still hears better with gain (38% against 40% at
     * -20 dB when only detection changed), so each stage gets the signal it does best with.
     */
    public void accept(float[] recognise, float[] detect, int count) {
        float[] chunk = count == recognise.length ? recognise.clone() : Arrays.copyOf(recognise, count);
        float[] detection = detectionAudio(count == detect.length ? detect.clone() : Arrays.copyOf(detect, count));
        vad.acceptWaveform(detection);
        while (!vad.empty()) vad.pop(); // segments are not used; the VAD's speech state bounds utterances
        long now;
        synchronized (this) { append(chunk); now = fed; }
        // A level gate beside Silero won on the desktop bench and lost on the phone; see docs/FLUID_INTERPRETATION.md.
        boolean detected = vad.isSpeechDetected();
        if (!detected) waitForPause = false;
        else if (waitForPause) detected = false;
        if (detected && speaking && now - utteranceStart >= maxWindow) {
            // Still talking: commit this window and open a fresh one without reporting a pause.
            // shortcut: rolling recognition still cuts at its 8 s limit; only decoding once was measured with a
            // quiet cut. Upgrade when speaker-wer-bench.py shows it helps Speaker mode.
            long cut = finishOnly ? quietCut(now) : now;
            schedule(true, cut);
            synchronized (this) { open = new Utterance(); open.windowStart = cut; }
            utteranceStart = cut;
            nextStep = now + STEP;
        }
        if (detected && !speaking) {
            speaking = true;
            synchronized (this) { open = new Utterance(); open.windowStart = Math.max(bufferStart, fed - ONSET_PAD); }
            utteranceStart = now;
            nextStep = now + STEP;
            RoomActivity.set(true);
            listener.onActivity(true);
        } else if (speaking && !detected) {
            speaking = false;
            schedule(true);
            RoomActivity.set(false);
            listener.onActivity(false);
        } else if (speaking && !finishOnly && now >= nextStep) {
            nextStep = now + STEP;
            if (queuedSteps.get() == 0) schedule(false);
        }
    }

    /** The denoised copy, or the chunk itself without a denoiser; a failing frame falls back to raw audio. */
    private float[] detectionAudio(float[] chunk) {
        if (denoiser == null) return chunk;
        try {
            DenoisedAudio cleaned = denoiser.run(chunk, RATE);
            return cleaned.getSamples();
        } catch (RuntimeException error) {
            return chunk;
        }
    }

    /**
     * Speaker mode's hold button was let go: commit what was said now, without waiting for a pause. The
     * microphone stays open. The same speech must not start a new utterance (its window would reach back
     * ONSET_PAD and repeat the last words), so one starts only after detection has heard a pause.
     */
    public void endUtterance() {
        waitForPause = true;
        if (speaking) { speaking = false; schedule(true); RoomActivity.set(false); listener.onActivity(false); }
    }

    /** True after endUtterance until detection hears a pause. Touched only on the capture thread. */
    private boolean waitForPause;

    /** End of capture: commit whatever is still being said. */
    public void flush() {
        vad.flush();
        while (!vad.empty()) vad.pop();
        if (speaking) { speaking = false; schedule(true); listener.onActivity(false); }
        RoomActivity.set(false);
    }

    /** The quietest moment shortly before now, so a forced cut falls between words; see DecodeWindow. */
    private synchronized long quietCut(long now) {
        long from = Math.max(now - DecodeWindow.LOOK_BACK, open == null ? now : open.windowStart);
        return from + DecodeWindow.quietest(copy(from, now));
    }

    private void schedule(boolean finish) { schedule(finish, fed); }

    /** end is written and read on the capture thread, as fed is, so later audio never joins this decode. */
    private void schedule(boolean finish, long end) {
        Utterance utterance;
        synchronized (this) {
            utterance = open;
            if (finish) open = null;
        }
        if (utterance == null) return;
        if (!finish) queuedSteps.incrementAndGet();
        decoder.execute(() -> {
            try { decode(utterance, end, finish); }
            finally { if (!finish) queuedSteps.decrementAndGet(); }
        });
    }

    private void decode(Utterance utterance, long end, boolean finish) {
        float[] samples;
        long start;
        long startMs;
        long endMs;
        synchronized (this) {
            start = Math.max(utterance.windowStart, bufferStart);
            samples = copy(start, end);
            startMs = msOf(start);
            endMs = msOf(end);
        }
        if (samples.length < RATE / 5 && !finish) return;
        long began = android.os.SystemClock.elapsedRealtime();
        List<RollingCommit.Clause> clauses;
        try {
            OfflineRecognizerResult result = finish ? OnceDecoder.finish(recognizer, samples, finishOnly) : OnceDecoder.decode(recognizer, samples);
            boolean kept = LanguageGuard.keep(result.getLang(), expected, lastHanCaptionMs, startMs);
            if (!kept) android.util.Log.i("TranslaterTiming", "rolling decode dropped language " + result.getLang());
            if (finish) {
                // Durations and sizes only, never words. A live room run produced <sil> for three utterances that
                // the same recording decodes as speech on the desktop, so a finishing decode reports the window it
                // was actually given.
                String heard = result.getText() == null ? "" : result.getText();
                android.util.Log.i("TranslaterTiming", "decode finish window " + (endMs - startMs) + " ms, "
                    + samples.length + " samples, " + heard.trim().length() + " chars, took "
                    + (android.os.SystemClock.elapsedRealtime() - began) + " ms"
                    + (heard.contains("<sil>") ? ", silence" : ""));
            }
            clauses = utterance.commit.update(kept ? result.getTokens() : new String[0], kept ? result.getTimestamps() : new float[0], startMs, endMs, finish);
            long advance = utterance.commit.advanceMs();
            if (advance > 0) {
                synchronized (this) { utterance.windowStart = Math.max(utterance.windowStart, start + advance * RATE / 1000 - RATE / 10); }
            }
        } catch (RuntimeException error) {
            // A failed step costs nothing: the next one decodes the same audio. A failed finish is speech lost, so say so.
            android.util.Log.w("TranslaterTiming", "decode failed, " + samples.length + " samples" + (finish ? ", speech lost" : "") + ": " + error.getClass().getSimpleName());
            return;
        }
        android.util.Log.i("TranslaterTiming", "rolling decode " + samples.length * 1000L / RATE + " ms of audio in "
            + (android.os.SystemClock.elapsedRealtime() - began) + " ms" + (finish ? ", finish" : ""));
        for (RollingCommit.Clause clause : clauses) {
            long segmentId = sequence.incrementAndGet();
            float[] voice;
            synchronized (this) { voice = copy(sampleOf(clause.fromMs), sampleOf(clause.toMs)); }
            // Pitch at 8 kHz costs a quarter of the work and still resolves 70 to 350 Hz; it rides with the text so
            // the translation can be spoken in a matching voice without waiting for the voiceprint.
            PitchGender.Estimate pitch = PitchGender.estimate(halfRate(voice), RATE / 2);
            listener.onSentence(segmentId, clause.text, clause.fromMs, clause.toMs, pitch.medianHz, pitch.voicedFrames);
            if (speakers != null && clause.toMs - clause.fromMs >= 1000) {
                speakerDecoder.execute(() -> decodeSpeaker(segmentId, voice));
            }
        }
    }

    private void append(float[] chunk) {
        int length = (int) (fed - bufferStart);
        if (length + chunk.length > buffer.length) {
            int drop = length + chunk.length - KEEP;
            System.arraycopy(buffer, drop, buffer, 0, length - drop);
            bufferStart += drop;
            length -= drop;
        }
        System.arraycopy(chunk, 0, buffer, length, chunk.length);
        fed += chunk.length;
        fedAtMs = System.currentTimeMillis();
    }

    private float[] copy(long from, long to) {
        long first = Math.max(from, bufferStart);
        long last = Math.max(first, Math.min(to, fed));
        return Arrays.copyOfRange(buffer, (int) (first - bufferStart), (int) (last - bufferStart));
    }

    /** Capture is read in real time, so the latest chunk's arrival places every kept sample on the wall clock. */
    private long msOf(long sample) { return fedAtMs - (fed - sample) * 1000L / RATE; }

    private long sampleOf(long ms) { return fed - (fedAtMs - ms) * RATE / 1000L; }

    /** Halve the sample rate by averaging pairs, which also low-passes before decimating. */
    private static float[] halfRate(float[] samples) {
        float[] half = new float[samples.length / 2];
        for (int index = 0; index < half.length; index++) half[index] = (samples[2 * index] + samples[2 * index + 1]) * 0.5f;
        return half;
    }

    private void decodeSpeaker(long segmentId, float[] samples) {
        long began = android.os.SystemClock.elapsedRealtime();
        float[] embedding = voiceprint(samples);
        if (embedding != null && embedding.length > 0) listener.onSpeaker(segmentId, embedding);
        android.util.Log.i("TranslaterTiming", "speaker evidence " + segmentId + " in "
            + (android.os.SystemClock.elapsedRealtime() - began) + " ms");
    }

    /** A short or noisy clause remains unlabelled; text recognition still succeeds. */
    private float[] voiceprint(float[] samples) {
        if (speakers == null || samples.length < RATE) return null;
        OnlineStream stream = null;
        try {
            stream = speakers.createStream();
            stream.acceptWaveform(samples, RATE);
            stream.inputFinished();
            return speakers.isReady(stream) ? speakers.compute(stream) : null;
        } catch (RuntimeException error) { return null; }
        finally { if (stream != null) stream.release(); }
    }

    public void release() {
        RoomActivity.set(false);
        decoder.shutdown();
        try { decoder.awaitTermination(5, TimeUnit.SECONDS); } catch (InterruptedException error) { Thread.currentThread().interrupt(); }
        speakerDecoder.shutdown();
        try { speakerDecoder.awaitTermination(5, TimeUnit.SECONDS); } catch (InterruptedException error) { Thread.currentThread().interrupt(); }
        vad.release();
        if (denoiser != null) denoiser.release();
        // Kept for the next run; see the class comment. Every queued decode has finished by now.
        keep(modelKey, recognizer);
        if (speakers != null) speakers.release();
    }
}
