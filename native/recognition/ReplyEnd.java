package com.translater.recognition;

/**
 * Decides when a reply opened by a headphone tap is over: the wearer has spoken, and has then been quiet for END.
 *
 * Nothing but silence shows that someone has stopped, so END is as short as was safe on 19 real replies recorded on
 * the S24 (scripts/reply-end-bench.py, 22/12/2026). The longest pause inside a sentence was 0.58 s; finishing after
 * 0.6 s cut none of them, after 0.4 s it cut two.
 *
 * Other people may still be talking when the wearer stops, so speech only counts as the wearer's while it is within
 * BELOW of the loudest speech heard in this reply: the phone is nearer to them than to the room. Someone as loud as
 * the wearer does hold the reply open, until a tap, the button or the longest reply ends it. FLOOR is there because
 * Silero calls digital silence speech.
 *
 * The voice detector can be wrong both ways, and the recogniser is asked to settle it. While the detector has heard
 * nobody, UNSURE asks once a second for the words so far, and accept() ends the reply on them. When a pause holds no
 * real words, nothing() forgets the noise that looked like speech.
 *
 * Invariants: DONE never comes before SPOKEN of detected speech; SILENT comes at most once, never after they have
 * spoken and only when the recogniser, asked at GIVE_UP or later, has found no sentence either; speech after PAUSED or
 * DONE takes either back. One thread, except over(), which any thread may read. Pure Java so it runs on the host.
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
    /** An accidental tap, or one headphones send by themselves, must not keep the room unheard for a minute. */
    private static final int GIVE_UP = ReplyHold.RATE * 8;
    private static final int ASK = ReplyHold.RATE;
    /** Mean square ratios: 15 dB below the wearer, and -65 dBFS. */
    private static final float BELOW = 0.0316f;
    private static final float FLOOR = 3.16e-7f;
    /** Weight of the newest window: the level follows a syllable, not a click. */
    private static final float NEWEST = 0.3f;

    private final Voice voice;
    private final float[] window = new float[WINDOW];
    private int filled;
    private float level;
    private float loudest;
    private int heard;
    private int spoken;
    private int quiet;
    private boolean paused;
    private volatile boolean over;
    private boolean gaveUp;
    /** When the recogniser was last asked, in samples heard, and whether it has since found nothing at GIVE_UP or later. */
    private int asked;
    private boolean empty;

    ReplyEnd(Voice voice) { this.voice = voice; }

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
        if (speaking && level > Math.max(FLOOR, loudest * BELOW)) {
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
