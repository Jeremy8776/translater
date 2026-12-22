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
import java.util.concurrent.atomic.AtomicReference;

/**
 * Hears the wearer's reply inside Listen, in their own language, while the room recogniser stays as it is.
 *
 * Listen for Chinese runs FireRedASR2, which also knows English, so it was tried first. With one press per line
 * and other people talking 10 dB below the wearer it made 37 to 45% errors and wrote Chinese in 5 of 16 presses;
 * SenseVoice fixed to English made 6 to 7% and never wrote Chinese, about ten times faster
 * (scripts/reply-press-bench.py). So the reply has its own SenseVoice, from the sentence pack that is already
 * installed. It is loaded after listening has begun, so Start is no slower.
 *
 * With headphones connected their microphone hears the reply and their tap controls it (ReplyHeadphones); each chunk
 * they cannot supply stays the phone's own. A reply opened by their tap finishes by itself when the wearer stops
 * speaking (ReplyEnd); one held with a finger never does. That and the time limits run here, on the audio, because
 * JavaScript timers stop when the app is not in front. JavaScript is told, and lets the press go as for a tap.
 *
 * The words of a tapped reply are decoded as soon as a pause may be its end, so most of the silence that proves the
 * end is not waited for twice. If the wearer goes on, that decode is thrown away. The words also overrule the voice
 * detector, which has missed a clear reply and can take a noise for one (read).
 *
 * Threading: take() runs on the capture thread and never waits for a decode; loading, listening for the end, decoding
 * and release run on one worker thread, in order. The listener is called on that thread once per press, with "" when nothing was said.
 */
final class ReplyRecognizer implements AutoCloseable {
    interface Listener {
        void onReply(String text, long fromMs, long toMs, float pitchHz, int voicedFrames);
        /**
         * "spoken": a tapped reply is over, because the wearer has stopped. "silent": one was opened and nothing said.
         * "longest": the reply is as long as one can be.
         */
        void onControl(String action);
    }

    /**
     * 12 dB more for the detector's copy, never for the recogniser or the level. Silero heard nothing in "Can you hear
     * me?" said at -48 dBFS on the S24 (22/12/2026), which SenseVoice could read; from 7 dB up it heard every saved reply.
     */
    private static final float DETECTOR_GAIN = 4f;

    private static final String LOG = "TranslaterTiming";
    /** One voice, so longer than the room's window, but long audio is still cut, at a quiet moment. */
    private static final int WINDOW = ReplyHold.RATE * 12;

    /** Just under what ReplyHold keeps, so nothing said is cut without a sign. */
    private static final int LONGEST = ReplyHold.RATE * 58;

    private final ReplyHold button = new ReplyHold();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Listener listener;
    /** Null when headphones play no part, as with a test recording. */
    private final ReplyHeadphones headphones;
    /** Run when the headphones can play again after the open press. */
    private final AtomicReference<Runnable> released = new AtomicReference<>();
    private volatile boolean closed;
    /** The open reply's end, when it is to be found; null for one held with a finger. Set by the capture thread. */
    private volatile ReplyEnd ending;
    /** The worker saw a pause, or has heard nobody, and wants the reply so far, which only the capture thread may copy. */
    private volatile ReplyEnd wanted;
    private OfflineRecognizer recognizer;
    private Vad detector;
    /** What the last pause was decoded to; null once the wearer has gone on. Worker thread. */
    private Heard early;
    /** The words found when the detector last heard nobody, to see whether they are still changing. Worker thread. */
    private String before = "";

    private static final class Heard {
        final String text;
        final PitchGender.Estimate pitch;
        Heard(String text, PitchGender.Estimate pitch) { this.text = text; this.pitch = pitch; }
    }

    ReplyRecognizer(File sentencePack, String language, ReplyHeadphones headphones, Listener listener) {
        this.headphones = headphones;
        this.listener = listener;
        worker.execute(() -> load(sentencePack, language));
    }

    /** ready runs when playback may go on: at once, or after a release once the headphones' call link has closed. */
    void hold(boolean down, Runnable ready) {
        boolean wait = !down && headphones != null && headphones.inUse();
        if (wait) settle(ready);
        button.hold(down);
        if (!wait) ready.run();
    }

    private void settle(Runnable next) {
        Runnable earlier = released.getAndSet(next);
        if (earlier != null) earlier.run();
    }

    /** Capture thread: whether this chunk, before gain, is the wearer replying. If so it may now hold headphone audio. */
    boolean take(float[] chunk, int count) {
        ReplyEnd open = ending;
        boolean worn = headphones != null && button.busy() && headphones.take(chunk, count);
        // The tail is for a word still on its way when the button is let go. After a proven silence there is none.
        if (open != null && open.over()) button.tail(0);
        else if (worn) button.tail(ReplyHold.HEADSET_TAIL);
        else if (open != null) button.tail(ReplyHold.TAIL);
        boolean theirs = button.take(chunk, count, System.currentTimeMillis());
        ReplyHold.Press press = button.finished();
        boolean began = button.began();
        // The chunk that ends one press can begin the next, and then belongs to the next.
        if (open != null && !began) listen(open, chunk, count);
        if (press != null) {
            if (headphones != null) headphones.end(() -> settle(null));
            ending = null;
            worker.execute(() -> answer(press, open));
        }
        if (began && headphones != null && headphones.begin()) {
            ReplyEnd next = new ReplyEnd(this::speaking);
            ending = next;
            worker.execute(() -> { early = null; before = ""; if (detector != null) detector.reset(); });
            listen(next, chunk, count);
        }
        if (button.passed(LONGEST, count)) listener.onControl("longest");
        return theirs;
    }

    /** Capture thread: pass a tapped reply's audio on, and a copy of all of it when one is wanted. */
    private void listen(ReplyEnd reply, float[] chunk, int count) {
        float[] heard = Arrays.copyOf(chunk, count);
        worker.execute(() -> follow(reply, heard));
        if (wanted != reply) return;
        wanted = null;
        float[] soFar = button.soFar();
        worker.execute(() -> { if (!closed) read(reply, soFar); });
    }

    /** Settle by the words what the detector could not: a pause with none is noise, and a finished sentence is a reply. */
    private void read(ReplyEnd reply, float[] soFar) {
        if (!reply.paused() && reply.spoken()) return;
        Heard heard = words(soFar);
        int count = heard == null ? 0 : ReplyWords.count(heard.text);
        if (reply.paused()) {
            // A decode that failed says nothing about the audio.
            if (heard != null && count == 0) reply.nothing();
            else early = heard;
            return;
        }
        String now = count < 2 ? "" : ReplyWords.plain(heard.text);
        boolean settled = !now.isEmpty() && now.equals(before);
        before = now;
        if (!settled) { reply.answered(count >= 2); return; }
        early = heard;
        reply.accept();
        android.util.Log.i(LOG, "reply found by its words, the detector heard nobody");
        if (ending == reply) finish();
    }

    private void finish() {
        headphones.finished();
        listener.onControl("spoken");
    }

    private void follow(ReplyEnd reply, float[] chunk) {
        if (closed || detector == null) return;
        int decided = reply.hear(chunk, chunk.length);
        if (!reply.paused()) early = null;
        // A decision about a press already let go must not close the one after it.
        if (ending != reply) return;
        if (decided == ReplyEnd.PAUSED || decided == ReplyEnd.UNSURE) wanted = reply;
        if (decided == ReplyEnd.DONE) finish();
        if (decided == ReplyEnd.SILENT) listener.onControl("silent");
    }

    private boolean speaking(float[] window) {
        float[] louder = new float[window.length];
        for (int index = 0; index < window.length; index++) louder[index] = Math.max(-1f, Math.min(1f, window[index] * DETECTOR_GAIN));
        detector.acceptWaveform(louder);
        boolean speaking = detector.isSpeechDetected();
        while (!detector.empty()) detector.pop();
        return speaking;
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

    private void answer(ReplyHold.Press press, ReplyEnd ended) {
        if (closed) return;
        long began = android.os.SystemClock.elapsedRealtime();
        Heard ready = ended != null && ended.paused() ? early : null;
        early = null;
        Heard heard = ready != null ? ready : words(press.samples);
        // Without the detector's word for it, one word is not enough: silence makes those up.
        int count = heard == null ? 0 : ReplyWords.count(heard.text);
        boolean speech = count > 1 || (count == 1 && (ready != null || (detector != null && speech(press.samples))));
        String text = speech ? heard.text : "";
        PitchGender.Estimate pitch = speech ? heard.pitch : null;
        // Durations and sizes only, never words.
        android.util.Log.i(LOG, "reply press " + (press.toMs - press.fromMs) + " ms, " + (speech ? "speech" : "no speech") + ", "
            + text.length() + " chars, took " + (android.os.SystemClock.elapsedRealtime() - began) + " ms"
            + (ready != null ? ", decoded in the pause" : "") + (ended != null && ended.over() ? ", ended by itself" : ""));
        listener.onReply(text, press.fromMs, press.toMs, pitch == null ? 0 : pitch.medianHz, pitch == null ? 0 : pitch.voicedFrames);
    }

    /** The words in this audio, which silence can make up (ReplyWords), or null when it could not be decoded. Leaves the detector alone: it may be mid-reply. */
    private Heard words(float[] samples) {
        try {
            if (recognizer == null) return null;
            // Four seconds are plenty for a pitch, and judging a long reply whole would delay it.
            return new Heard(decode(samples), PitchGender.estimate(Arrays.copyOf(samples, Math.min(samples.length, ReplyHold.RATE * 4)), ReplyHold.RATE));
        } catch (RuntimeException error) {
            android.util.Log.w(LOG, "reply decode failed: " + error.getClass().getSimpleName());
            return null;
        }
    }

    /** Whether the detector hears anyone in a whole press. */
    private boolean speech(float[] samples) {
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

    /** Ends with the capture: a press still waiting is dropped, as Stop drops any speech not yet committed. */
    @Override public void close() {
        closed = true;
        if (headphones != null) headphones.close();
        settle(null);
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
