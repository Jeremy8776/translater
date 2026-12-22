package com.translater.recognition;

import java.util.Locale;

/**
 * How loud the wearer and the phone's own voice are at each microphone while a reply is open, as numbers for the log.
 *
 * Whether the wearer can be heard over the phone rests on one thing no desktop can measure: how much of the phone's
 * Chinese reaches the headphones' microphone (docs/FLUID_INTERPRETATION.md). The wearer may talk over the phone, so
 * what is heard while it speaks is a mixture: its quiet end (the 10%) is the phone alone, if they were ever silent.
 *
 * Capture thread only. Pure Java so it runs on the host.
 */
final class ReplyLevels {
    static final int WEARER = 0;
    static final int PHONE = 1;
    static final int NOBODY = 2;
    private static final String[] NAMES = { "wearer", "phone talking", "nobody" };
    private static final int LOWEST = 120;

    /** By microphone (ReplyEnd's PHONE and HEADPHONES), then by who, then how many reads were this many dB below full. */
    private final int[][][] reads = new int[2][NAMES.length][LOWEST + 1];

    void add(int microphone, int who, float[] chunk, int count) {
        double sum = 0;
        for (int index = 0; index < count; index++) sum += chunk[index] * chunk[index];
        double level = -10 * Math.log10(Math.max(sum / Math.max(count, 1), 1e-12));
        reads[microphone][who][(int) Math.max(0, Math.min(LOWEST, Math.round(level)))]++;
    }

    /** dBFS at 10, 50 and 90% of the reads, and how many there were; a microphone that heard nothing is left out. */
    String summary() {
        StringBuilder out = new StringBuilder();
        for (int microphone = 1; microphone >= 0; microphone--) {
            out.append(out.length() > 0 ? "; " : "").append(microphone == ReplyEnd.HEADPHONES ? "headphones" : "phone");
            for (int who = 0; who < NAMES.length; who++) {
                int[] found = reads[microphone][who];
                int total = 0;
                for (int count : found) total += count;
                if (total == 0) continue;
                out.append(String.format(Locale.ROOT, ", %s %d/%d/%d dBFS in %d", NAMES[who], at(found, total, 0.1), at(found, total, 0.5), at(found, total, 0.9), total));
            }
        }
        return out.toString();
    }

    private static int at(int[] found, int total, double share) {
        int passed = 0;
        for (int below = LOWEST; below >= 0; below--) {
            passed += found[below];
            if (passed >= Math.max(1, total * share)) return -below;
        }
        return 0;
    }
}
