package com.translater.recognition;

import java.util.Arrays;

/**
 * The audio of one hold of Listen's reply button, taken out of the room audio by its press and release.
 *
 * The press and its release are the only boundaries here: a slow first word or a pause for thought cannot cut a reply
 * held with a finger. One opened by a tap is cut into replies while it stays down (cut). The press reaches the capture thread up to one read
 * late, so the read before it is kept as well, and TAIL after the release covers audio still in the buffer.
 *
 * Invariants: hold() may be called from any thread, take() only from the capture thread; every hold(true) ends
 * in exactly one finished press (besides any cut from it), even a tap shorter than one read, so the caller always gets an answer; no more
 * than LONGEST is kept, and the chunks past it still belong to the press. Pure Java so it runs on the host.
 */
final class ReplyHold {
    static final int RATE = 16000;
    static final int TAIL = RATE / 5;
    /** Bluetooth audio arrives later than the phone's, so the last word needs a longer tail. */
    static final int HEADSET_TAIL = RATE / 2;
    static final int LONGEST = RATE * 60;

    /** A finished press: its audio, and the wall-clock ms it was heard. */
    static final class Press {
        final float[] samples;
        final long fromMs;
        final long toMs;
        Press(float[] samples, long fromMs, long toMs) { this.samples = samples; this.fromMs = fromMs; this.toMs = toMs; }
    }

    private volatile boolean down;
    private volatile int asked;
    private int served;
    private boolean taking;
    private boolean began;
    /** Samples heard since the release. */
    private int after;
    private int tail = TAIL;
    private float[] before = new float[0];
    private float[] kept = new float[RATE * 8];
    private int length;
    private Press finished;

    synchronized void hold(boolean value) {
        if (value && !down) asked++;
        down = value;
    }

    /** Whether this chunk is the wearer's reply rather than the room. nowMs is when its last sample was heard. */
    boolean take(float[] chunk, int count, long nowMs) {
        // Pressed again before the last tail ran out: the first press is complete as it is.
        if (taking && served != asked) finish(nowMs - count * 1000L / RATE);
        if (!taking && served != asked) {
            taking = true;
            began = true;
            served = asked;
            after = 0;
            tail = TAIL;
            length = 0;
            append(before, before.length);
        }
        if (!taking) { before = Arrays.copyOf(chunk, count); return false; }
        append(chunk, count);
        if (!down) {
            after += count;
            if (after >= tail) finish(nowMs);
        }
        return true;
    }

    /** Whether the next chunk will belong to a press. */
    boolean busy() { return taking || served != asked; }

    /** Whether a press started with the last chunk, once. */
    boolean began() {
        boolean value = began;
        began = false;
        return value;
    }

    /** The open press keeps this much after its release (0: up to the next read); the next one starts from TAIL again. */
    void tail(int samples) { tail = samples; }

    /** Whether the last chunk, of this many samples, took a press that is still down past this length. */
    boolean passed(int samples, int count) { return taking && down && length >= samples && length - count < samples; }

    /** A copy of the open press so far. */
    float[] soFar() { return Arrays.copyOf(kept, length); }

    /**
     * End the open press here and carry on in a new one, which starts with the last samples of this one. Null when none
     * is down. The new press was not asked for, so it is not announced by began(), and one release still ends it.
     */
    Press cut(int overlap, long nowMs) {
        return split(length, length - Math.min(overlap, length), nowMs);
    }

    /** As cut, but at this many samples from the start of the open press: everything after them belongs to the next. */
    Press cutAt(int at, long nowMs) { return at <= 0 || at > length ? null : split(at, at, nowMs); }

    private Press split(int end, int next, long nowMs) {
        if (!taking || !down) return null;
        Press press = new Press(Arrays.copyOf(kept, end), nowMs - length * 1000L / RATE, nowMs - (length - end) * 1000L / RATE);
        System.arraycopy(kept, next, kept, 0, length - next);
        length -= next;
        return press;
    }

    /** The press that ended with the last chunk, once; null when none did. */
    Press finished() {
        Press press = finished;
        finished = null;
        return press;
    }

    private void append(float[] chunk, int count) {
        int room = Math.min(count, LONGEST - length);
        if (room <= 0) return;
        if (length + room > kept.length) kept = Arrays.copyOf(kept, Math.min(LONGEST, Math.max(kept.length * 2, length + room)));
        System.arraycopy(chunk, 0, kept, length, room);
        length += room;
    }

    private void finish(long toMs) {
        taking = false;
        before = new float[0];
        finished = new Press(Arrays.copyOf(kept, length), toMs - length * 1000L / RATE, toMs);
    }
}
