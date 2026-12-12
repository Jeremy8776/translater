package com.translater.recognition;

import java.util.Locale;

/**
 * One log line a minute, and one at the end, that say whether a long session is holding up.
 *
 * The 20 minute gate asks four things nothing recorded before: is audio being lost, is memory
 * growing, is the phone heating, and did capture carry on with the app not in front. The
 * recogniser feeds this once a second with numbers it already has; this class only keeps the
 * worst values and words the lines. Numbers only, never speech.
 *
 * "Audio behind" is wall-clock time since capture opened, less the audio actually read. The
 * microphone is read in real time, so a figure that grows minute by minute is audio the phone
 * dropped because it could not keep up or was not running. A steady small figure is the read
 * buffer and means nothing was lost.
 */
final class EnduranceLog {
    static final long EVERY_MS = 60_000;
    private static final int RATE = 16000;
    private long nextAt = EVERY_MS;
    private boolean seen;
    private long elapsedMs, behindMs, worstBehindMs;
    private int peakMemoryMb, worstThermal = -1, firstBattery = -1, battery = -1, sentences, backgroundSeconds;

    static long behindMs(long elapsedMs, long samples) { return Math.max(0, elapsedMs - samples * 1000 / RATE); }

    /**
     * Feed about once a second. Returns the line for a completed minute, otherwise null.
     * thermal is PowerManager's status (0 none to 6 shutdown) and battery a percentage; -1 is unknown.
     */
    String observe(long elapsedMs, long samples, int memoryMb, int peakMemoryMb, int thermal, int battery,
            boolean foreground, boolean serviceHeld, int sentences) {
        seen = true;
        this.elapsedMs = elapsedMs;
        behindMs = behindMs(elapsedMs, samples);
        worstBehindMs = Math.max(worstBehindMs, behindMs);
        this.peakMemoryMb = Math.max(this.peakMemoryMb, peakMemoryMb);
        worstThermal = Math.max(worstThermal, thermal);
        if (firstBattery < 0) firstBattery = battery;
        this.battery = battery;
        this.sentences = sentences;
        if (!foreground) backgroundSeconds++;
        if (elapsedMs < nextAt) return null;
        long minute = elapsedMs / EVERY_MS;
        nextAt = (minute + 1) * EVERY_MS;
        return String.format(Locale.ROOT,
            "endurance minute %d: audio behind %d ms, memory %d MB (peak %d), thermal %s, battery %s, app %s, background service %s, sentences %d",
            minute, behindMs, memoryMb, this.peakMemoryMb, known(thermal, ""), known(battery, "%"),
            foreground ? "in front" : "not in front", serviceHeld ? "held" : "not held", sentences);
    }

    /** The whole run in one line, or null when capture never opened. */
    String end() {
        if (!seen) return null;
        return String.format(Locale.ROOT,
            "endurance end: listened %d s, audio behind %d ms (worst %d), peak memory %d MB, worst thermal %s, battery %s to %s, about %d s not in front, sentences %d",
            elapsedMs / 1000, behindMs, worstBehindMs, peakMemoryMb, known(worstThermal, ""),
            known(firstBattery, "%"), known(battery, "%"), backgroundSeconds, sentences);
    }

    private static String known(int value, String unit) { return value < 0 ? "unknown" : value + unit; }
}
