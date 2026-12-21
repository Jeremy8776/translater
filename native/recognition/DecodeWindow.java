package com.translater.recognition;

/**
 * Where to cut speech that never pauses, and when a decode is worth a second try. Pure Java so it runs on the host.
 *
 * FireRed decodes each utterance once, so nobody pausing means a cut at the window's limit. That cut landed
 * mid-word, and FireRed often read the piece after it as nothing but "<sil>": 49 of 281 pieces of 2 s or more in
 * the room run of 8 December 2026, and none on silent digital input. On a desktop replay of 11 room recordings,
 * cutting at the quietest moment of the last 1.2 s took error from 16.4% to 9.8%; looking back 0.8 or 1.6 s
 * scored the same within a point. Decoding a silent piece again behind 0.3 s of silence took the old cut to 11.2%
 * and the new one to 9.3%. See docs/FLUID_INTERPRETATION.md, "Cutting at a quiet moment".
 */
final class DecodeWindow {
    private static final int RATE = 16000;
    /** How far back from the limit a cut may move. */
    static final int LOOK_BACK = RATE * 6 / 5;
    /** The stretch judged for quiet: about one gap between syllables. */
    static final int QUIET = RATE / 10;
    private static final int HOP = QUIET / 4;
    /** Shorter pieces are usually room noise or a trailing breath, where silence is the right answer. */
    static final int RETRY_FROM = RATE * 3 / 2;
    static final int RETRY_PAD = RATE * 3 / 10;

    private DecodeWindow() { }

    /** The middle of the quietest QUIET samples, as an index into recent; its end when there is too little to judge. */
    static int quietest(float[] recent) {
        if (recent.length < QUIET) return recent.length;
        int best = 0;
        double lowest = Double.MAX_VALUE;
        for (int from = 0; from + QUIET <= recent.length; from += HOP) {
            double energy = 0;
            for (int index = from; index < from + QUIET; index++) energy += recent[index] * recent[index];
            if (energy < lowest) { lowest = energy; best = from; }
        }
        return best + QUIET / 2;
    }

    /** Whether a finished decode heard nothing in a piece long enough to hold speech. */
    static boolean retry(String text, int samples) {
        return samples >= RETRY_FROM && (text == null || text.replace("<sil>", "").trim().isEmpty());
    }

    /** The piece behind a little silence, which gives the recogniser a clean start. */
    static float[] padded(float[] samples) {
        float[] out = new float[samples.length + RETRY_PAD];
        System.arraycopy(samples, 0, out, RETRY_PAD, samples.length);
        return out;
    }
}
