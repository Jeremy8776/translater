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
 * A phrase that is finished leaves while they are still talking (ReplyPhrases): the worker finds it, the capture thread
 * cuts its audio off the front, and the same reply goes on with the rest.
 *
 * The phone says one reply aloud while the wearer speaks the next. The headphones' microphone hears them over it; the
 * phone's does not, so without the headphones' the open microphone is deaf until the phone has finished.
 *
 * Threading: take() runs on the capture thread and never waits for a decode; loading, listening for the end, decoding
 * and release run on one worker thread, in order. The listener is called on that thread: once for each press let go,
 * with "" when nothing was said, and once for each reply cut from an open one.
 */
final class ReplyRecognizer implements AutoCloseable {
    interface Listener {
        void onReply(String text, long fromMs, long toMs, float pitchHz, int voicedFrames);
        /** The wearer has paused after these words. The next reply is most likely exactly them, so work on it can start. */
        void onDraft(String text);
        /**
         * For a tapped press, which stays open. "speaking": the wearer has begun. "spoken": they have paused, and the
         * reply is on its way. "quiet": what had begun was not them, or nothing has been said for a while.
         * "deaf" and "hearing": the phone has begun, or stopped, talking over the open microphone.
         * For one held with a finger, "longest": it is as long as one can be.
         */
        void onControl(String action);
    }

    private static final String LOG = "TranslaterTiming";
    /** The worker may be part way through a long decode; longer than this and something is wrong. */
    private static final long CHECK_MS = 5000;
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
    /** A finished phrase the worker has found, until the capture thread has cut its audio off the reply. */
    private volatile Sent sent;
    /** Phrases found, and phrases cut off or given up: while they differ, a copy of the audio still holds one already sent. */
    private volatile int found;
    private int settled;
    /** The phone was speaking during the last chunk, unheard by the headphones' microphone. Capture thread. */
    private boolean deafened;
    /** The microphone the last chunk came from, and a copy of it when that was the headphones'. Capture thread. */
    private int source;
    private float[] worn;
    private ReplyLevels levels = new ReplyLevels();
    private volatile ReplyEar ear;
    /** What the last pause was decoded to; null once the wearer has gone on. Worker thread. */
    private ReplyEar.Heard early;
    /** The words found when the detector last heard nobody, to see whether they are still changing. Worker thread. */
    private String before = "";
    /** Whether "speaking" was the last thing said of the reply. Worker thread. */
    private boolean announced;
    private final ReplyPhrases phrases = new ReplyPhrases();
    /** Samples heard since the last look for a phrase. Worker thread. */
    private int since;

    private static final class Sent {
        final ReplyEnd reply;
        final ReplyPhrases.Phrase phrase;
        /** Where the phrase ends in the open press. */
        final int at;
        final PitchGender.Estimate pitch;
        Sent(ReplyEnd reply, ReplyPhrases.Phrase phrase, int at, PitchGender.Estimate pitch) { this.reply = reply; this.phrase = phrase; this.at = at; this.pitch = pitch; }
    }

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
        boolean open = ending != null, phone = RoomActivity.phoneSpeaking();
        int who = phone ? ReplyLevels.PHONE : open && ending.talking() ? ReplyLevels.WEARER : ReplyLevels.NOBODY;
        if (open) levels.add(ReplyEnd.PHONE, who, chunk, count);
        // Their audio is late, so in an open microphone it does not take over in the middle of a word, unless the phone speaks.
        boolean taken = headphones != null && button.busy() && headphones.take(chunk, count, !open || phone || !ending.talking());
        source = taken ? ReplyEnd.HEADPHONES : ReplyEnd.PHONE;
        worn = taken ? Arrays.copyOf(chunk, count) : null;
        if (taken) button.tail(ReplyHold.HEADSET_TAIL);
        if (taken && open) levels.add(ReplyEnd.HEADPHONES, who, chunk, count);
        boolean deaf = open && phone && !taken && !headphones.live();
        // Theirs, but late: a gap is better than the phone hearing itself.
        if (open && phone && !taken && !deaf) Arrays.fill(chunk, 0, count, 0f);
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
            ReplyEnd last = ending;
            forget();
            if (last != null && !began && !deaf) listen(last, chunk, count);
            if (headphones != null) headphones.end(() -> settle(null));
            ending = null;
            worker.execute(() -> answer(press, last, true));
            if (last != null) android.util.Log.i(LOG, "reply levels, 10/50/90%: " + levels.summary());
            levels = new ReplyLevels();
        }
        if (began && headphones != null && headphones.begin()) begin(new float[2]);
        if (ending != null && !deaf) follow(chunk, count);
        else if (ending == null && button.passed(LONGEST, count)) listener.onControl("longest");
        if (deafened && !deaf && ending != null) listener.onControl("hearing");
        deafened = deaf && ending != null;
        return theirs;
    }

    /**
     * Capture thread, after take(): whether the chunk taken is also for the room recogniser, because it came from an
     * open microphone, which the family is heard through too. Never for a held button, or before others() can tell them apart.
     */
    boolean sharesRoom() { ReplyEar loaded = ear; return ending != null && loaded != null && loaded.knowsLanguages(); }

    /** Whether this is the other person's language. Waits for the worker, so never on the capture thread. */
    boolean others(float[] samples) {
        try {
            return worker.submit(() -> !closed && ear != null && ear.in(other, samples)).get(CHECK_MS, TimeUnit.MILLISECONDS);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        } catch (java.util.concurrent.ExecutionException | java.util.concurrent.TimeoutException | java.util.concurrent.RejectedExecutionException error) {
            android.util.Log.w(LOG, "open microphone language check failed: " + error.getClass().getSimpleName());
        }
        return false;
    }

    /** Capture thread: whether a call link has closed since this last said so, which leaves the phone's microphone quiet. */
    boolean linkClosed() { return headphones != null && headphones.linkClosed(); }

    /** Capture thread: what the headphones' microphone gave for the last chunk, for the recording; null when nothing. */
    float[] headphoneAudio() { return worn; }

    /** Capture thread: an open press's next chunk, after whatever the worker has asked for. */
    private void follow(float[] chunk, int count) {
        ReplyEnd open = ending;
        send(open);
        if (deafened) cut(false, 0);
        else if (dropped == open && !open.spoken()) cut(false, OVERLAP);
        else if (cut == open && open.over()) cut(true, OVERLAP);
        // Nobody pauses for this long only when others talk too; what was said is not lost.
        else if (button.passed(LONGEST, count)) cut(true, OVERLAP);
        listen(ending, chunk, count);
    }

    /** Capture thread: let a finished phrase go, and go on with the audio after it. */
    private void send(ReplyEnd open) {
        Sent ready = sent;
        if (ready == null) return;
        ReplyHold.Press press = ready.reply == open ? button.cutAt(ready.at, System.currentTimeMillis()) : null;
        forget();
        if (press == null) return;
        worker.execute(() -> {
            if (closed) return;
            // Durations and sizes only, never words.
            android.util.Log.i(LOG, "reply phrase " + (press.toMs - press.fromMs) + " ms, " + ready.phrase.text.length() + " chars, sent "
                + (System.currentTimeMillis() - press.toMs) + " ms after it was said, still talking");
            listener.onReply(ready.phrase.text, press.fromMs, press.toMs, ready.pitch.medianHz, ready.pitch.voicedFrames);
        });
    }

    /** Capture thread: a phrase found is cut off now or not at all; not at all, its audio is answered with the rest. */
    private void forget() {
        if (sent == null) return;
        sent = null;
        settled++;
    }

    /** Capture thread: end the reply being spoken, keep it or not, and go on listening for the next. */
    private void cut(boolean keep, int overlap) {
        ReplyEnd open = ending;
        ReplyHold.Press press = button.cut(overlap, System.currentTimeMillis());
        if (press == null) return;
        forget();
        if (keep) worker.execute(() -> answer(press, open, false));
        begin(open.loudest());
    }

    private void begin(float[] loudness) {
        ending = new ReplyEnd(window -> ear.speaking(window), loudness);
        worker.execute(() -> { early = null; before = ""; announced = false; since = 0; phrases.restart(); if (ear != null) ear.restart(); });
    }

    /** Capture thread: pass a tapped reply's audio on, and a copy of all of it when one is wanted. */
    private void listen(ReplyEnd reply, float[] chunk, int count) {
        float[] heard = Arrays.copyOf(chunk, count);
        int from = source;
        worker.execute(() -> hear(reply, heard, from));
        if (wanted != reply || sent != null) return;
        wanted = null;
        float[] soFar = button.soFar();
        int gone = settled;
        // A phrase found since this copy was made is still in it, and would be sent twice.
        worker.execute(() -> { if (closed) return; if (gone == found) read(reply, soFar); else wanted = reply; });
    }

    private void hear(ReplyEnd reply, float[] chunk, int microphone) {
        if (closed || ear == null || !ear.follows()) return;
        int decided = reply.hear(chunk, chunk.length, microphone);
        if (!reply.paused()) early = null;
        // What is decided about a reply already cut or let go must not touch the one after it.
        if (ending != reply) return;
        if (reply.spoken() && !reply.paused()) announce(true, "speaking");
        since += chunk.length;
        boolean look = reply.spoken() && !reply.paused() && since >= ReplyPhrases.STEP && sent == null;
        if (look) since = 0;
        if (look || decided == ReplyEnd.PAUSED || decided == ReplyEnd.UNSURE) wanted = reply;
        if (decided == ReplyEnd.DONE) finish(reply);
        if (decided == ReplyEnd.SILENT) {
            dropped = reply;
            listener.onControl("quiet");
        }
    }

    /** Settle by the words what the detector could not: a pause with none is noise, and a finished sentence is a reply. */
    private void read(ReplyEnd reply, float[] all) {
        float[] soFar = reply.own(all);
        if (!reply.paused() && reply.spoken()) { phrase(reply, soFar, all.length - soFar.length); return; }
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
            } else {
                early = heard;
                if (heard != null && ending == reply) listener.onDraft(heard.text);
            }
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

    /** Look for a phrase that is finished though the wearer is not. before: samples of the press that came before these. */
    private void phrase(ReplyEnd reply, float[] soFar, int before) {
        if (soFar.length < ReplyPhrases.LEAST || ending != reply) return;
        com.k2fsa.sherpa.onnx.OfflineRecognizerResult line = ear.timed(soFar);
        ReplyPhrases.Phrase phrase = line == null ? null : phrases.next(line.getTokens(), line.getTimestamps(), soFar);
        if (phrase == null || phrase.at <= 0 || ReplyWords.count(phrase.text) < 2) return;
        float[] said = Arrays.copyOf(soFar, phrase.at);
        // Not theirs, or too short to tell: it stays, and the pause decides.
        if (another(said) || ending != reply) return;
        found++;
        sent = new Sent(reply, phrase, before + phrase.at, ReplyEar.pitch(said));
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
