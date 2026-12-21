package com.translater.recognition;

import com.k2fsa.sherpa.onnx.OfflineModelConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig;
import com.k2fsa.sherpa.onnx.SileroVadModelConfig;
import com.k2fsa.sherpa.onnx.Vad;
import com.k2fsa.sherpa.onnx.VadModelConfig;
import java.io.File;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Hears the wearer's reply inside Listen, in their own language, while the room recogniser stays as it is.
 *
 * Listen for Chinese runs FireRedASR2, which also knows English, so it was tried first. With one press per line
 * and other people talking 10 dB below the wearer it made 37 to 45% errors and wrote Chinese in 5 of 16 presses;
 * SenseVoice fixed to English made 6 to 7% and never wrote Chinese, about ten times faster
 * (scripts/reply-press-bench.py). So the reply has its own SenseVoice, from the sentence pack that is already
 * installed. It is loaded after listening has begun, so Start is no slower.
 *
 * Threading: take() runs on the capture thread and never waits for a decode; loading, decoding and release run on
 * one worker thread. The listener is called on that thread once per press, with "" when nothing was said.
 */
final class ReplyRecognizer implements AutoCloseable {
    interface Listener { void onReply(String text, long fromMs, long toMs, float pitchHz, int voicedFrames); }

    private static final String LOG = "TranslaterTiming";
    /** One voice, so longer than the room's window, but long audio is still cut, at a quiet moment. */
    private static final int WINDOW = ReplyHold.RATE * 12;

    private final ReplyHold button = new ReplyHold();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Listener listener;
    private volatile boolean closed;
    private OfflineRecognizer recognizer;
    private Vad detector;

    ReplyRecognizer(File sentencePack, String language, Listener listener) {
        this.listener = listener;
        worker.execute(() -> load(sentencePack, language));
    }

    void hold(boolean down) { button.hold(down); }

    /** Capture thread: whether this chunk, before gain, is the wearer replying. The chunk is copied, never kept. */
    boolean take(float[] chunk, int count) {
        boolean theirs = button.take(chunk, count, System.currentTimeMillis());
        ReplyHold.Press press = button.finished();
        if (press != null) worker.execute(() -> answer(press));
        return theirs;
    }

    private void load(File directory, String language) {
        long began = android.os.SystemClock.elapsedRealtime();
        try {
            OfflineSenseVoiceModelConfig senseVoice = new OfflineSenseVoiceModelConfig();
            senseVoice.setModel(new File(directory, "model.int8.onnx").getPath());
            senseVoice.setLanguage(language);
            senseVoice.setUseInverseTextNormalization(true);
            OfflineModelConfig model = new OfflineModelConfig();
            model.setSenseVoice(senseVoice);
            model.setTokens(new File(directory, "tokens.txt").getPath());
            model.setNumThreads(2);
            model.setProvider("cpu");
            OfflineRecognizerConfig config = new OfflineRecognizerConfig();
            config.setModelConfig(model);
            config.setDecodingMethod("greedy_search");
            recognizer = new OfflineRecognizer(null, config);
            SileroVadModelConfig silero = new SileroVadModelConfig();
            silero.setModel(new File(directory, "silero_vad.onnx").getPath());
            silero.setThreshold(0.5f);
            silero.setMinSilenceDuration(0.3f);
            silero.setMinSpeechDuration(0.1f);
            silero.setWindowSize(512);
            silero.setMaxSpeechDuration(60f);
            VadModelConfig vad = new VadModelConfig();
            vad.setSileroVadModelConfig(silero);
            vad.setSampleRate(ReplyHold.RATE);
            vad.setNumThreads(1);
            vad.setProvider("cpu");
            detector = new Vad(null, vad);
            android.util.Log.i(LOG, "reply recogniser (" + language + ") loaded in " + (android.os.SystemClock.elapsedRealtime() - began) + " ms");
        } catch (RuntimeException | LinkageError error) {
            android.util.Log.w(LOG, "reply recogniser could not load: " + error.getClass().getSimpleName());
        }
    }

    private void answer(ReplyHold.Press press) {
        if (closed) return;
        long began = android.os.SystemClock.elapsedRealtime();
        String text = "";
        PitchGender.Estimate pitch = null;
        boolean speech = false;
        try {
            speech = recognizer != null && detector != null && speech(press.samples);
            if (speech) {
                text = decode(press.samples);
                // Four seconds are plenty for a pitch, and judging a long reply whole would delay it.
                pitch = PitchGender.estimate(Arrays.copyOf(press.samples, Math.min(press.samples.length, ReplyHold.RATE * 4)), ReplyHold.RATE);
            }
        } catch (RuntimeException error) {
            android.util.Log.w(LOG, "reply decode failed: " + error.getClass().getSimpleName());
        }
        // Durations and sizes only, never words.
        android.util.Log.i(LOG, "reply press " + (press.toMs - press.fromMs) + " ms, " + (speech ? "speech" : "no speech") + ", "
            + text.length() + " chars, took " + (android.os.SystemClock.elapsedRealtime() - began) + " ms");
        listener.onReply(text, press.fromMs, press.toMs, pitch == null ? 0 : pitch.medianHz, pitch == null ? 0 : pitch.voicedFrames);
    }

    /** SenseVoice writes "The." or "I." for a silent press, which would then be said aloud, so silence is checked first. */
    private boolean speech(float[] samples) {
        detector.reset();
        boolean heard = false;
        for (int from = 0; from + 512 <= samples.length && !heard; from += 512) {
            detector.acceptWaveform(Arrays.copyOfRange(samples, from, from + 512));
            heard = detector.isSpeechDetected();
        }
        while (!detector.empty()) detector.pop();
        return heard;
    }

    private String decode(float[] samples) {
        StringBuilder text = new StringBuilder();
        int from = 0;
        while (from < samples.length) {
            int end = samples.length;
            if (end - from > WINDOW) {
                int search = from + WINDOW - DecodeWindow.LOOK_BACK;
                end = search + DecodeWindow.quietest(Arrays.copyOfRange(samples, search, from + WINDOW));
            }
            String piece = OnceDecoder.decode(recognizer, Arrays.copyOfRange(samples, from, end)).getText();
            if (piece != null && !piece.trim().isEmpty()) text.append(text.length() > 0 ? " " : "").append(piece.trim());
            from = end;
        }
        return text.toString();
    }

    /** Ends with the capture: a press still waiting is dropped, as Stop drops any speech not yet committed. */
    @Override public void close() {
        closed = true;
        worker.execute(() -> {
            if (recognizer != null) recognizer.release();
            if (detector != null) detector.release();
            recognizer = null;
            detector = null;
        });
        worker.shutdown();
        try { worker.awaitTermination(5, TimeUnit.SECONDS); } catch (InterruptedException error) { Thread.currentThread().interrupt(); }
    }
}
