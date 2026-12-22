package com.translater.recognition;

import java.io.File;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;

/** The replay bench depends on this file being a valid WAV with the channels in a known order. */
public final class SessionRecorderTest {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    public static void main(String[] args) throws Exception {
        File directory = Files.createTempDirectory("translater-recording-").toFile();
        try {
            SessionRecorder recorder = new SessionRecorder(new File(directory, "nested"), "session");
            float[] raw = new float[1600];
            float[] processed = new float[1600];
            float[] second = new float[1600];
            float[] reference = new float[1600];
            for (int index = 0; index < 1600; index++) { raw[index] = 0.25f; processed[index] = index == 0 ? 1.5f : -0.5f; second[index] = -0.125f; reference[index] = 0.0625f; }
            recorder.frame(raw, processed, second, reference, 1600);
            recorder.event("partial", "can you\thear\nme");
            recorder.frame(raw, processed, null, null, 800);
            recorder.event("final", "can you hear me");
            recorder.close();

            byte[] bytes = Files.readAllBytes(new File(directory, "nested/session.wav").toPath());
            ByteBuffer wav = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
            check(new String(bytes, 0, 4, StandardCharsets.US_ASCII).equals("RIFF"), "not RIFF");
            check(wav.getInt(4) == 36 + 2400 * 8, "RIFF size wrong: " + wav.getInt(4));
            check(wav.getShort(22) == 4 && wav.getInt(24) == 16000 && wav.getInt(28) == 16000 * 8 && wav.getShort(32) == 8 && wav.getShort(34) == 16, "format wrong");
            check(wav.getInt(40) == 2400 * 8 && bytes.length == 44 + 2400 * 8, "data size wrong");
            check(wav.getShort(44) == 8192, "raw channel first: " + wav.getShort(44));
            check(wav.getShort(46) == 32767, "processed channel clamps: " + wav.getShort(46));
            check(wav.getShort(48) == -4096, "second microphone third: " + wav.getShort(48));
            check(wav.getShort(50) == 2048, "playback reference fourth: " + wav.getShort(50));
            check(wav.getShort(54) == -16384, "processed channel second: " + wav.getShort(54));
            int laterFrame = 44 + 1600 * 8;
            check(wav.getShort(laterFrame + 4) == 0 && wav.getShort(laterFrame + 6) == 0, "missing channels are silence");

            List<String> lines = Files.readAllLines(new File(directory, "nested/session.events.tsv").toPath());
            check(lines.get(0).equals("ms\ttype\tvalue"), "events header");
            check(lines.get(1).equals("100\tpartial\tcan you hear me"), "partial line: " + lines.get(1));
            check(lines.get(2).equals("150\tfinal\tcan you hear me"), "final line: " + lines.get(2));

            // Swiping the app away never reaches close(): the results so far and all but the last seconds of sound must be readable.
            SessionRecorder killed = new SessionRecorder(directory, "killed");
            float[] whole = new float[16000];
            for (int count = 0; count < 11; count++) killed.frame(whole, whole, null, null, 16000);
            killed.event("final", "still here");
            byte[] cut = Files.readAllBytes(new File(directory, "killed.wav").toPath());
            check(ByteBuffer.wrap(cut).order(ByteOrder.LITTLE_ENDIAN).getInt(40) == 160000 * 8, "header is current to ten seconds");
            check(cut.length == 44 + 176000 * 8, "sound after the header rewrite is appended, not written over: " + cut.length);
            check(Files.readAllLines(new File(directory, "killed.events.tsv").toPath()).get(1).equals("11000\tfinal\tstill here"), "events reach the file at once");
            killed.close();

            SessionRecorder silent = new SessionRecorder(directory, "silent", false);
            silent.frame(raw, processed, null, null, 1600);
            silent.event("final", "words only");
            silent.close();
            check(!new File(directory, "silent.wav").exists(), "low storage keeps no sound");
            check(Files.readAllLines(new File(directory, "silent.events.tsv").toPath()).get(1).equals("100\tfinal\twords only"), "results keep audio time without sound");
            check(SessionRecorder.hasRoom(6_000_000_000L) && !SessionRecorder.hasRoom(SessionRecorder.RESERVE + 1), "half an hour must fit above the reserve");
            check(SessionRecorder.seconds(128000) == 1.0, "seconds from bytes");

            // A session now runs until it is stopped, so capture rolls to a fresh file when this one
            // fills rather than silently keeping only the first half hour of a long sitting.
            SessionRecorder rolling = new SessionRecorder(directory, "capped");
            check(!rolling.full(), "an empty recording is not full");
            rolling.frame(raw, processed, null, null, 1600);
            check(!rolling.full(), "a tenth of a second is not full");
            rolling.close();
            check(SessionRecorder.MAX_SAMPLES == 16000L * 60 * 30, "the cap is half an hour of audio");
            check(!SessionRecorder.atCap(SessionRecorder.MAX_SAMPLES - 1), "one sample short still records");
            check(SessionRecorder.atCap(SessionRecorder.MAX_SAMPLES), "the cap itself is full");
        } finally {
            try (java.util.stream.Stream<java.nio.file.Path> paths = Files.walk(directory.toPath())) {
                paths.sorted(java.util.Comparator.reverseOrder()).forEach(path -> path.toFile().delete());
            }
        }
    }
}
