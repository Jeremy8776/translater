package com.translater.recognition;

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
 * they cannot supply stays the phone's own.
 *
 * A press held with a finger is one reply. One opened by a tap stays open until the wearer closes it, and is cut into
 * a reply at each pause (ReplyEnd). That runs here, on the audio, because JavaScript timers stop when the app is not in
 * front. The words are decoded as soon as a pause may be an end, so most of the silence that proves it is not waited
 * for twice, and they overrule the voice detector, which has missed a clear reply and can take a noise for one (read).
 * While the phone says a reply aloud the open microphone is deaf, or it would hear the phone.
 *
 * Threading: take() runs on the capture thread and never waits for a decode; loading, listening for the end, decoding
 * and release run on one worker thread, in order. The listener is called on that thread: once for each press let go,
 * with "" when nothing was said, and once for each reply cut from an open one.
 */
final class ReplyRecognizer implements AutoCloseable {
    interface Listener {
        void onReply(String text, long fromMs, long toMs, float pitchHz, int voicedFrames);
        /**
         * For a tapped press, which stays open. "speaking": the wearer has begun. "spoken": they have paused, and the
         * reply is on its way. "quiet": what had begun was not them, or nothing has been said for a while.
         * "deaf" and "hearing": the phone has begun, or stopped, talking over the open microphone.
         * For one held with a finger, "longest": it is as long as one can be.
         */
        void onControl(String action);
    }

    private static final String LOG = "TranslaterTiming";
    /** Just under what ReplyHold keeps, so nothing said is cut without a sign. */
    private static final int LONGEST = ReplyHold.RATE * 58;
    /** What a cut leaves for the next reply, in case its first sound came before the cut. Shorter than any end's silence. */
    private static final int OVERLAP = ReplyHold.RATE * 3 / 10;

    private final ReplyHold button = new ReplyHold();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Listener listener;
    private final String other;
    /** Null when headphones play no part, as with a test recording. */
    private final ReplyHeadphones headphones;
    /** Run when the headphones can play again after the open press. */
    private final AtomicReference<Runnable> released = new AtomicReference<>();
    private volatile boolean closed;
    /** The reply being spoken into a press opened by a tap; null for one held with a finger. Set by the capture thread. */
    private volatile ReplyEnd ending;
    /** What the worker asks of the capture thread, which alone may touch the audio: a copy, a cut, or to start afresh. */
    private volatile ReplyEnd wanted;
    private volatile ReplyEnd cut;
    private volatile ReplyEnd dropped;
    /** The phone was speaking during the last chunk. Capture thread. */
    private boolean deafened;
    private ReplyEar ear;
    /** What the last pause was decoded to; null once the wearer has gone on. Worker thread. */
    private ReplyEar.Heard early;
    /** The words found when the detector last heard nobody, to see whether they are still changing. Worker thread. */
    private String before = "";
    /** Whether "speaking" was the last thing said of the reply. Worker thread. */
    private boolean announced;

    /** other: the other person's language, never taken for a reply from an open microphone; "" when not known. */
    ReplyRecognizer(File sentencePack, String language, String other, ReplyHeadphones headphones, Listener listener) {
        this.headphones = headphones;
        this.listener = listener;
        this.other = other;
        worker.execute(() -> ear = new ReplyEar(sentencePack, language));
        if (headphones != null) worker.execute(() -> { if (!closed) ear.loadLanguages(sentencePack); });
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
        boolean worn = headphones != null && button.busy() && headphones.take(chunk, count);
        if (worn) button.tail(ReplyHold.HEADSET_TAIL);
        boolean deaf = ending != null && RoomActivity.phoneSpeaking();
        if (deaf) {
            // Someone still speaking has their words so far kept; the phone's voice must not join them.
            if (!deafened) {
                if (ending.spoken()) listener.onControl("spoken");
                cut(ending.spoken(), 0);
                listener.onControl("deaf");
            }
            Arrays.fill(chunk, 0, count, 0f);
        }
        boolean theirs = button.take(chunk, count, System.currentTimeMillis());
        ReplyHold.Press press = button.finished();
        boolean began = button.began();
        if (press != null) {
            ReplyEnd open = ending;
            if (open != null && !began && !deaf) listen(open, chunk, count);
            if (headphones != null) headphones.end(() -> settle(null));
            ending = null;
            worker.execute(() -> answer(press, open, true));
        }
        if (began && headphones != null && headphones.begin()) begin(0);
        if (ending != null && !deaf) follow(chunk, count);
        else if (ending == null && button.passed(LONGEST, count)) listener.onControl("longest");
        if (deafened && !deaf && ending != null) listener.onControl("hearing");
        deafened = deaf && ending != null;
        return theirs;
    }

    /** Capture thread: an open press's next chunk, after whatever the worker has asked for. */
    private void follow(float[] chunk, int count) {
        ReplyEnd open = ending;
        if (deafened) cut(false, 0);
        else if (dropped == open && !open.spoken()) cut(false, OVERLAP);
        else if (cut == open && open.over()) cut(true, OVERLAP);
        // Nobody pauses for this long only when others talk too; what was said is not lost.
        else if (button.passed(LONGEST, count)) cut(true, OVERLAP);
        listen(ending, chunk, count);
    }

    /** Capture thread: end the reply being spoken, keep it or not, and go on listening for the next. */
    private void cut(boolean keep, int overlap) {
        ReplyEnd open = ending;
        ReplyHold.Press press = button.cut(overlap, System.currentTimeMillis());
        if (press == null) return;
        if (keep) worker.execute(() -> answer(press, open, false));
        begin(open.loudest());
    }

    private void begin(float loudness) {
        ending = new ReplyEnd(window -> ear.speaking(window), loudness);
        worker.execute(() -> { early = null; before = ""; announced = false; if (ear != null) ear.restart(); });
    }

    /** Capture thread: pass a tapped reply's audio on, and a copy of all of it when one is wanted. */
    private void listen(ReplyEnd reply, float[] chunk, int count) {
        float[] heard = Arrays.copyOf(chunk, count);
        worker.execute(() -> hear(reply, heard));
        if (wanted != reply) return;
        wanted = null;
        float[] soFar = button.soFar();
        worker.execute(() -> { if (!closed) read(reply, soFar); });
    }

    private void hear(ReplyEnd reply, float[] chunk) {
        if (closed || ear == null || !ear.follows()) return;
        int decided = reply.hear(chunk, chunk.length);
        if (!reply.paused()) early = null;
        // What is decided about a reply already cut or let go must not touch the one after it.
        if (ending != reply) return;
        if (reply.spoken() && !reply.paused()) announce(true, "speaking");
        if (decided == ReplyEnd.PAUSED || decided == ReplyEnd.UNSURE) wanted = reply;
        if (decided == ReplyEnd.DONE) finish(reply);
        if (decided == ReplyEnd.SILENT) {
            dropped = reply;
            listener.onControl("quiet");
        }
    }

    /** Settle by the words what the detector could not: a pause with none is noise, and a finished sentence is a reply. */
    private void read(ReplyEnd reply, float[] all) {
        if (!reply.paused() && reply.spoken()) return;
        float[] soFar = reply.own(all);
        ReplyEar.Heard heard = ear.words(soFar);
        int count = heard == null ? 0 : ReplyWords.count(heard.text);
        if (reply.paused()) {
            boolean another = count > 0 && another(soFar);
            // A decode that failed says nothing about the audio.
            if (heard != null && (count == 0 || another)) {
                reply.nothing();
                // Other people's words must not open the wearer's next line.
                if (another && ending == reply) dropped = reply;
                if (ending == reply) announce(false, "quiet");
            } else early = heard;
            return;
        }
        String now = count < 2 ? "" : ReplyWords.plain(heard.text);
        boolean settled = !now.isEmpty() && now.equals(before);
        if (settled && another(soFar)) {
            if (ending == reply) dropped = reply;
            return;
        }
        before = now;
        if (!settled) { reply.answered(!now.isEmpty()); return; }
        early = heard;
        reply.accept();
        android.util.Log.i(LOG, "reply found by its words, the detector heard nobody");
        if (ending == reply) finish(reply);
    }

    private boolean another(float[] samples) {
        boolean another = ear.in(other, samples);
        if (another) android.util.Log.i(LOG, "reply left out: said in the other language");
        return another;
    }

    private void finish(ReplyEnd reply) {
        cut = reply;
        announced = false;
        listener.onControl("spoken");
    }

    private void announce(boolean speaking, String action) {
        if (announced == speaking) return;
        announced = speaking;
        listener.onControl(action);
    }

    /** Turn a press into its words. One let go is always answered; one cut from an open press only when it has some. */
    private void answer(ReplyHold.Press press, ReplyEnd ended, boolean released) {
        if (closed || ear == null) return;
        long began = android.os.SystemClock.elapsedRealtime();
        ReplyEar.Heard ready = ended != null && ended.paused() ? early : null;
        early = null;
        float[] samples = ended == null ? press.samples : ended.own(press.samples);
        ReplyEar.Heard heard = ready != null ? ready : ear.words(samples);
        // Without the detector's word for it, one word is not enough: silence makes those up.
        int count = heard == null ? 0 : ReplyWords.count(heard.text);
        boolean speech = count > 1 || (count == 1 && (ready != null || ear.speech(samples)));
        // A finger on the button says whose words these are; an open microphone does not.
        if (speech && ended != null && ready == null && another(samples)) speech = false;
        String text = speech ? heard.text : "";
        PitchGender.Estimate pitch = speech ? heard.pitch : null;
        // Durations and sizes only, never words.
        android.util.Log.i(LOG, "reply press " + (press.toMs - press.fromMs) + " ms, " + (speech ? "speech" : "no speech") + ", "
            + text.length() + " chars, took " + (android.os.SystemClock.elapsedRealtime() - began) + " ms"
            + (ready != null ? ", decoded in the pause" : "") + (released ? "" : ", microphone still open"));
        if (released || speech) listener.onReply(text, press.fromMs, press.toMs, pitch == null ? 0 : pitch.medianHz, pitch == null ? 0 : pitch.voicedFrames);
    }

    /** Ends with the capture: a press still waiting is dropped, as Stop drops any speech not yet committed. */
    @Override public void close() {
        closed = true;
        if (headphones != null) headphones.close();
        settle(null);
        worker.execute(() -> { if (ear != null) ear.close(); });
        worker.shutdown();
        try { worker.awaitTermination(5, TimeUnit.SECONDS); } catch (InterruptedException error) { Thread.currentThread().interrupt(); }
    }
}
