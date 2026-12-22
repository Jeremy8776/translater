package com.translater.recognition;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;

/** Weeks of log must survive kills, gaps and time zones: nothing lost, repeated or deleted. */
public final class KeptLogFileTest {
    private static final long DAY = 1_797_952_000L; // 22/12/2026, 15:06:40 UTC
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }
    private static String line(long second, int ms, String text) { return String.format("         %d.%03d 11808 11866 I TranslaterTiming: %s", second, ms, text); }

    private static List<String> all(File directory) throws Exception {
        List<String> lines = new ArrayList<>();
        File[] files = directory.listFiles();
        java.util.Arrays.sort(files);
        for (File file : files) lines.addAll(Files.readAllLines(file.toPath()));
        return lines;
    }

    public static void main(String[] args) throws Exception {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        File directory = Files.createTempDirectory("translater-kept-").toFile();
        try {
            check(KeptLogFile.stamp(line(DAY, 718, "a")) == DAY * 1000 + 718, "epoch time read");
            check(KeptLogFile.stamp("--------- beginning of main") == -1 && KeptLogFile.stamp("") == -1
                && KeptLogFile.stamp("# 2026-12-22 15:00:00 +0000 log opened") == -1, "banners and notes have no time");

            // Never closed, as when the app is swiped away.
            KeptLogFile first = new KeptLogFile(directory);
            check(first.last() == -1 && first.resume(DAY * 1000 + 5000) == null, "an empty log asks for everything");
            first.offer("--------- beginning of main");
            first.offer(line(DAY, 100, "one"));
            first.offer(line(DAY, 100, "same millisecond"));
            first.offer(line(DAY, 90, "written late by another thread"));
            check(all(directory).size() == 3, "every timed line is on disk before close: " + all(directory));

            KeptLogFile second = new KeptLogFile(directory);
            second.note(DAY * 1000 + 60_000, "app ended\nreason 10");
            check(second.last() == DAY * 1000 + 100, "resumes from the last line, not from a note");
            check(second.resume(DAY * 1000 + 60_000).equals(DAY + ".100"), "resume point as logcat wants it");
            second.offer(line(DAY, 100, "same millisecond"));
            second.offer(line(DAY, 101, "logged while nobody was reading"));
            second.offer(line(DAY, 101, "and its twin"));
            second.close();
            List<String> lines = all(directory);
            check(lines.size() == 6 && lines.get(3).startsWith("# ") && lines.get(3).endsWith("app ended reason 10"), "one note, no repeats: " + lines);
            check(new KeptLogFile(directory).last() == DAY * 1000 + 101, "a third start sees past the note");

            // A date is the phone's own, so flying west can write to an earlier name than the newest line's.
            KeptLogFile flying = new KeptLogFile(directory);
            flying.resume(Long.MAX_VALUE);
            TimeZone.setDefault(TimeZone.getTimeZone("Asia/Shanghai"));
            flying.offer(line(DAY + 7200, 0, "after midnight in China"));
            TimeZone.setDefault(TimeZone.getTimeZone("Europe/London"));
            flying.offer(line(DAY + 10800, 0, "back in London"));
            flying.close();
            check(new File(directory, "log-2026-12-23.txt").exists(), "a new local day is a new file");
            check(new KeptLogFile(directory).last() == (DAY + 10800) * 1000, "the newest line is found in the older name");

            KeptLogFile clock = new KeptLogFile(directory);
            check(clock.resume(DAY * 1000) == null, "a clock set back does not silence the log");
            clock.offer(line(DAY, 500, "kept"));
            clock.close();
            check(all(directory).size() == 9, "nothing is ever removed: " + all(directory).size());
        } finally {
            for (File file : directory.listFiles()) file.delete();
            directory.delete();
        }
    }
}
