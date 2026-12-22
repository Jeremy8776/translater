package com.translater.recognition;

/**
 * Reads a headphone tap out of Android's media buttons.
 *
 * Headphones send play, pause or play/pause according to what they believe the phone is doing, which can be out of
 * date, so all of them mean the same thing here: a tap. One tap can also arrive twice, as a button and as the call
 * link closing, so anything within SETTLE of the last tap is the same one. Next and previous are left alone.
 */
final class MediaTap {
    static final int HEADSETHOOK = 79;
    static final int PLAY_PAUSE = 85;
    static final int PLAY = 126;
    static final int PAUSE = 127;
    static final int DOWN = 0;
    static final long SETTLE = 700;

    private long quietUntil = Long.MIN_VALUE;

    static boolean handles(int key) { return key == HEADSETHOOK || key == PLAY_PAUSE || key == PLAY || key == PAUSE; }

    /** Whether this key event is a new tap; the release and the repeats of a long press are not. */
    synchronized boolean pressed(int key, int action, int repeat, long now) {
        return handles(key) && action == DOWN && repeat == 0 && accept(now);
    }

    /** A tap that arrived some other way. */
    synchronized boolean accept(long now) {
        if (now < quietUntil) return false;
        settle(now);
        return true;
    }

    /** Ignore buttons for a moment, in case headphones send one by themselves when a call link closes. */
    synchronized void settle(long now) { quietUntil = now + SETTLE; }
}
