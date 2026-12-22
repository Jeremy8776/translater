package com.translater.recognition;

/**
 * Decides when one reply into an open microphone is over: the wearer has spoken, and has then been quiet for END.
 * The microphone stays open; each reply has its own ReplyEnd.
 *
 * Nothing but silence shows that someone has stopped, so END is as short as was safe on 19 real replies recorded on
 * the S24 (scripts/reply-end-bench.py, 22/12/2026). The longest pause inside a sentence was 0.58 s; finishing after
 * 0.6 s cut none of them, after 0.4 s it cut two.
 *
 * Other people may still be talking when the wearer stops, so speech only counts as the wearer's while it is within
 * BELOW of the loudest speech heard in this reply or the one before: the phone is nearer to them than to the room.
 * Someone as loud as the wearer does hold the reply open, until a tap, the button or the longest reply ends it. FLOOR
 * is there because Silero calls digital silence speech.
 *
 * The voice detector can be wrong both ways, and the recogniser is asked to settle it. While the detector has heard
 * nobody, UNSURE asks once a second for the words so far, and accept() ends the reply on them. When a pause holds no
 * real words, nothing() forgets the noise that looked like speech.
 *
 * Invariants: DONE never comes before SPOKEN of detected speech; SILENT comes at most once, never after they have
 * spoken and only when the recogniser, asked at GIVE_UP or later, has found no sentence either; speech after PAUSED or
 * DONE takes either back. One thread, except over(), spoken() and loudest(), which any thread may read.
 * Pure Java so it runs on the host.
 */
final class ReplyEnd {
    /** The voice detector: whether someone is speaking in this window of WINDOW samples. */
    interface Voice { boolean speaking(float[] window); }

    static final int NOTHING = 0;
    /** A pause that may be the end: worth decoding now, so the words are ready if it is. */
    static final int PAUSED = 1;
    static final int DONE = 2;
    static final int SILENT = 3;
    /** Nobody heard yet: worth decoding, in case the detector is deaf to this voice. */
    static final int UNSURE = 4;

    static final int WINDOW = 512;
    static final int END = ReplyHold.RATE * 6 / 10;
    private static final int PAUSE = ReplyHold.RATE * 3 / 10;
    private static final int SPOKEN = ReplyHold.RATE / 4;
    /** After this long with nothing said the audio so far is let go, so an open microphone does not fill with silence. */
    private static final int GIVE_UP = ReplyHold.RATE * 8;
    private static final int ASK = ReplyHold.RATE;
    /** Kept from before the wearer is first heard, as the detector can miss a quiet first word. */
    private static final int LEAD = ReplyHold.RATE;
    /** Mean square ratios: 15 dB below the wearer, and -65 dBFS. */
    private static final float BELOW = 0.0316f;
    private static final float FLOOR = 3.16e-7f;
    /** Weight of the newest window: the level follows a syllable, not a click. */
    private static final float NEWEST = 0.3f;

    private final Voice voice;
    private final float[] window = new float[WINDOW];
    private int filled;
    private float level;
    /** The wearer's level in their last reply; 0 when there was none. */
    private final float expected;
    private volatile float loudest;
    private int heard;
    private volatile int spoken;
    private int quiet;
    /** Samples heard when the wearer first spoke. */
    private int from;
    private boolean paused;
    private volatile boolean over;
    private boolean gaveUp;
    /** When the recogniser was last asked, in samples heard, and whether it has since found nothing at GIVE_UP or later. */
    private int asked;
    private boolean empty;

    ReplyEnd(Voice voice, float expected) {
        this.voice = voice;
        this.expected = expected;
    }

    /** Hear the reply's next samples. Returns the furthest thing they decided, each reported once. */
    int hear(float[] chunk, int count) {
        int decided = NOTHING;
        for (int index = 0; index < count; index++) {
            window[filled++] = chunk[index];
            if (filled < WINDOW) continue;
            filled = 0;
            int now = judge();
            if (now != NOTHING) decided = now;
            else if (quiet == 0 && decided != UNSURE) decided = NOTHING;
        }
        return decided;
    }

    /** Whether the wearer has spoken and paused, and has said nothing since. */
    boolean paused() { return paused; }

    /** Whether the detector has heard enough of the wearer to find the end by itself. */
    boolean spoken() { return spoken >= SPOKEN; }

    /**
     * The end of this audio, from LEAD before the wearer was first heard: all of it when they were not. An open
     * microphone has heard the family first, and with 6 s of that in front 13 of 26 replies were taken for Chinese; none
     * with it cut off (22/12/2026). Same thread as hear(), which must have had the same audio.
     */
    float[] own(float[] samples) {
        int keep = spoken() ? heard - from + filled + LEAD : samples.length;
        return keep >= samples.length ? samples : java.util.Arrays.copyOfRange(samples, samples.length - keep, samples.length);
    }

    /** Mean square of the loudest speech in this reply, or in the one before when there was none, for the next to expect. */
    float loudest() { return spoken() && loudest > 0 ? loudest : expected; }

    /** The answer to UNSURE: whether there is a sentence so far, still changing. */
    void answered(boolean sentence) { empty = !sentence && asked >= GIVE_UP; }

    /** The recogniser has the same sentence twice running, so the wearer has finished one the detector missed. */
    void accept() {
        paused = true;
        over = true;
        gaveUp = true;
    }

    /** What sounded like speech held no words. */
    void nothing() {
        spoken = 0;
        loudest = 0;
        paused = false;
        over = false;
    }

    /** Whether the reply ended by itself and nothing has been said since. */
    boolean over() { return over; }

    private int judge() {
        float power = 0;
        for (float sample : window) power += sample * sample;
        level += (power / WINDOW - level) * NEWEST;
        heard += WINDOW;
        boolean speaking = voice.speaking(window);
        if (speaking && level > loudest) loudest = level;
        if (speaking && level > Math.max(FLOOR, Math.max(expected, loudest) * BELOW)) {
            if (spoken == 0) from = heard - WINDOW;
            spoken += WINDOW;
            quiet = 0;
            paused = false;
            over = false;
            return NOTHING;
        }
        quiet += WINDOW;
        if (spoken < SPOKEN) {
            if (gaveUp) return NOTHING;
            if (empty && quiet >= END) { gaveUp = true; return SILENT; }
            if (heard - asked < ASK) return NOTHING;
            asked = heard;
            return UNSURE;
        }
        if (!over && quiet >= END) { paused = true; over = true; return DONE; }
        if (!paused && quiet >= PAUSE) { paused = true; return PAUSED; }
        return NOTHING;
    }
}
