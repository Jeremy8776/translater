package com.translater.recognition;

/**
 * Headphone microphone audio on its way into a reply that the phone's microphone is also hearing.
 *
 * The phone's microphone never stops, and the capture loop asks here for each chunk it reads. It gets headphone audio
 * when there is some and keeps the phone's when there is not. So a slow Bluetooth link does not lose the first words,
 * and headphones that go away mid-reply do not lose the rest.
 *
 * A Bluetooth recording returns digital silence until its link carries sound, and for good if the phone mutes it.
 * Audio counts only from the first real sample, and stops counting after QUIET of nothing. A shorter run of zeros is a
 * headset that gates noise while its wearer is silent. The soundcore P30i did so for up to 4.3 s in the first test
 * (22/12/2026), and at 2 s was taken for dead: the reply went deaf just as the phone began to speak.
 *
 * Headphone audio arrives later than the phone's, so changing over in the middle of a word would repeat part of it. The
 * caller says when it may begin; until then only the newest is kept. push() and take() run on different threads. Pure Java so it runs on the host.
 */
final class HeadsetQueue {
    /** Kept back when starting, so an uneven link does not switch microphones on every late block. */
    static final int RESERVE = ReplyHold.RATE / 10;
    static final int QUIET = ReplyHold.RATE * 20;
    static final int LONGEST = ReplyHold.RATE * 5;
    /** Muted call capture on the S24 gave zeros with single-bit blips; a working microphone exceeds this in a silent room. */
    private static final int SIGNAL = 4;

    private final float[] ring = new float[LONGEST];
    private int from;
    private int size;
    private int silent;
    private boolean live;
    private boolean flowing;
    private boolean closed;
    private long used;

    synchronized void push(short[] block, int count) {
        if (closed) return;
        boolean sound = false;
        for (int index = 0; index < count && !sound; index++) sound = Math.abs(block[index]) >= SIGNAL;
        silent = sound ? 0 : silent + count;
        if (sound) live = true;
        else if (silent >= QUIET) { live = false; flowing = false; size = 0; }
        if (!live) return;
        for (int index = 0; index < count; index++) {
            if (size == LONGEST) { from = (from + 1) % LONGEST; size--; }
            ring[(from + size++) % LONGEST] = block[index] / 32768.0f;
        }
    }

    /** Replace this chunk with headphone audio; false leaves the phone's audio in it untouched. begin: it may take over from the phone now. */
    synchronized boolean take(float[] chunk, int count, boolean begin) {
        if (closed || !live) return false;
        if (!flowing && size >= count + RESERVE) {
            int stale = size - count - RESERVE;
            from = (from + stale) % LONGEST;
            size -= stale;
            flowing = begin;
        }
        if (flowing && size < count) flowing = false;
        if (!flowing) return false;
        for (int index = 0; index < count; index++) chunk[index] = ring[(from + index) % LONGEST];
        from = (from + count) % LONGEST;
        size -= count;
        used += count;
        return true;
    }

    /** The microphone is gone: what is queued is stale by now, so the phone's audio takes over at once. */
    synchronized void close() { closed = true; }

    synchronized boolean live() { return live && !closed; }

    /** Headphone samples that went into the reply. */
    synchronized long used() { return used; }
}
