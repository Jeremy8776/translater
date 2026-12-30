package com.translater.recognition;

import com.k2fsa.sherpa.onnx.OfflineModelConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizerResult;
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig;
import com.k2fsa.sherpa.onnx.SileroVadModelConfig;
import com.k2fsa.sherpa.onnx.Vad;
import com.k2fsa.sherpa.onnx.VadModelConfig;
import java.io.File;
import java.util.Arrays;

/**
 * The models a reply is heard with: SenseVoice for the words and Silero for whether anyone is speaking.
 *
 * Either may be missing after a failed load, and then hears nothing. One thread only, from construction to close():
 * the detector keeps state between windows, and a tapped reply is fed to it as it is spoken.
 */
final class ReplyEar implements AutoCloseable {
    private static final String LOG = "TranslaterTiming";
    /** One voice, so longer than the room's window, but long audio is still cut, at a quiet moment. */
    private static final int WINDOW = ReplyHold.RATE * 12;
    /**
     * 12 dB more for the detector's copy, never for the recogniser or the level. Silero heard nothing in "Can you hear
     * me?" said at -48 dBFS on the S24 (22/12/2026), which SenseVoice could read; from 7 dB up it heard every saved reply.
     */
    private static final float DETECTOR_GAIN = 4f;

    static final class Heard {
        final String text;
        final PitchGender.Estimate pitch;
        Heard(String text, PitchGender.Estimate pitch) { this.text = text; this.pitch = pitch; }
    }

    private OfflineRecognizer recognizer;
    /** The same model left to pick the language, which cannot be changed once loaded. Shared with Face to face: SentenceModel. */
    private volatile OfflineRecognizer languages;
    private String languagesKey = "";
    private Vad detector;

    ReplyEar(File directory, String language) {
        long began = android.os.SystemClock.elapsedRealtime();
        try {
            recognizer = senseVoice(directory, language);
            SileroVadModelConfig silero = new SileroVadModelConfig();
            silero.setModel(new File(directory, "silero_vad.onnx").getPath());
            silero.setThreshold(0.5f);
            silero.setMinSilenceDuration(0.1f);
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

    private static OfflineRecognizer senseVoice(File directory, String language) {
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
        return new OfflineRecognizer(null, config);
    }

    /** Load what in() needs; apart from the constructor so that a reply held with a finger need not wait for it. */
    void loadLanguages(File directory) {
        long began = android.os.SystemClock.elapsedRealtime();
        try {
            languagesKey = SentenceModel.key(directory, null, null, "");
            languages = SentenceModel.load(languagesKey, directory, null, null, "");
            android.util.Log.i(LOG, "reply language check loaded in " + (android.os.SystemClock.elapsedRealtime() - began) + " ms");
        } catch (RuntimeException | LinkageError error) {
            android.util.Log.w(LOG, "reply language check could not load: " + error.getClass().getSimpleName());
        }
    }

    /**
     * Whether this was said in the other person's language. An open microphone also hears the family, and SenseVoice
     * fixed to English makes stray words of their Chinese. Of 130 such lines 77 gave words; none passed this
     * check, which refused none of the wearer's 26 (scripts/reply-words-bench.py, 22/12/2026). It called 5 of those
     * Cantonese, so only the other person's own language counts. Without the model nothing is refused.
     */
    boolean in(String other, float[] samples) {
        if (languages == null || other.isEmpty()) return false;
        try {
            String found = OnceDecoder.decode(languages, Arrays.copyOfRange(samples, Math.max(0, samples.length - WINDOW), samples.length)).getLang();
            return found != null && found.replaceAll("[^a-z]", "").equals(other);
        } catch (RuntimeException error) {
            return false;
        }
    }

    /** Whether in() can tell. Any thread. */
    boolean knowsLanguages() { return languages != null; }

    /** Whether the detector can follow a reply. */
    boolean follows() { return detector != null; }

    /** Forget what came before: the next window is the start of something new. */
    void restart() { if (detector != null) detector.reset(); }

    /** Whether someone is speaking, as of this next window of a reply. */
    boolean speaking(float[] window) {
        float[] louder = new float[window.length];
        for (int index = 0; index < window.length; index++) louder[index] = Math.max(-1f, Math.min(1f, window[index] * DETECTOR_GAIN));
        detector.acceptWaveform(louder);
        boolean speaking = detector.isSpeechDetected();
        while (!detector.empty()) detector.pop();
        return speaking;
    }

    /**
     * The words in this audio, which silence can make up (ReplyWords), or null when it could not be decoded. Leaves the
     * detector alone: it may be mid-reply.
     */
    Heard words(float[] samples) {
        try {
            if (recognizer == null) return null;
            return new Heard(decode(samples), pitch(samples));
        } catch (RuntimeException error) {
            android.util.Log.w(LOG, "reply decode failed: " + error.getClass().getSimpleName());
            return null;
        }
    }

    /**
     * One decode with the time of every word, for finding a finished phrase in a line still being spoken; null when it
     * failed. Only the first WINDOW is read: a phrase is always found before that much has been said.
     */
    OfflineRecognizerResult timed(float[] samples) {
        try {
            return recognizer == null ? null : OnceDecoder.decode(recognizer, Arrays.copyOf(samples, Math.min(samples.length, WINDOW)));
        } catch (RuntimeException error) {
            android.util.Log.w(LOG, "reply decode failed: " + error.getClass().getSimpleName());
            return null;
        }
    }

    /** Four seconds are plenty for a pitch, and judging a long reply whole would delay it. */
    static PitchGender.Estimate pitch(float[] samples) {
        return PitchGender.estimate(Arrays.copyOf(samples, Math.min(samples.length, ReplyHold.RATE * 4)), ReplyHold.RATE);
    }

    /** Whether the detector hears anyone in a whole press. */
    boolean speech(float[] samples) {
        if (detector == null) return false;
        detector.reset();
        boolean heard = false;
        for (int from = 0; from + 512 <= samples.length && !heard; from += 512) heard = speaking(Arrays.copyOfRange(samples, from, from + 512));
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

    @Override public void close() {
        if (recognizer != null) recognizer.release();
        if (detector != null) detector.release();
        if (languages != null) SentenceModel.keep(languagesKey, languages);
        recognizer = null;
        languages = null;
        detector = null;
    }
}
