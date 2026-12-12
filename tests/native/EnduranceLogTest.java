package com.translater.recognition;

/** A long session reports once a minute, keeps its worst values, and says nothing when it never ran. */
public final class EnduranceLogTest {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    public static void main(String[] args) {
        check(new EnduranceLog().end() == null, "a run that never opened capture has nothing to report");
        check(EnduranceLog.behindMs(60_000, 16000L * 60) == 0, "audio read in real time is not behind");
        check(EnduranceLog.behindMs(60_000, 16000L * 58) == 2000, "two seconds never read are two seconds behind");
        check(EnduranceLog.behindMs(1000, 16000L * 2) == 0, "buffered audio read early is not negative lateness");

        EnduranceLog log = new EnduranceLog();
        int lines = 0;
        String minute = null;
        // 125 s: in front for the first 30 s, then the screen is off. Memory peaks, heat rises, one second of audio is lost.
        for (int second = 1; second <= 125; second++) {
            long samples = 16000L * (second >= 90 ? second - 1 : second);
            String line = log.observe(second * 1000L, samples, second == 70 ? 3900 : 3700, second >= 70 ? 3900 : 3700,
                second >= 100 ? 2 : 1, 90 - second / 60, second <= 30, true, second / 5);
            if (line != null) { lines++; if (minute == null) minute = line; }
        }
        check(lines == 2, "one line per completed minute, not per second: " + lines);
        check(minute.equals("endurance minute 1: audio behind 0 ms, memory 3700 MB (peak 3700), thermal 1, battery 89%, app not in front, background service held, sentences 12"), minute);
        String end = log.end();
        check(end.equals("endurance end: listened 125 s, audio behind 1000 ms (worst 1000), peak memory 3900 MB, worst thermal 2, battery 90% to 88%, about 95 s not in front, sentences 25"), end);

        EnduranceLog unknown = new EnduranceLog();
        String first = unknown.observe(60_000, 16000L * 60, 100, 100, -1, -1, true, false, 0);
        check(first.contains("thermal unknown, battery unknown, app in front, background service not held"), first);
        check(unknown.end().contains("worst thermal unknown, battery unknown to unknown"), unknown.end());
    }
}
