package com.translater.recognition;

import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** The phone's test input must read exactly the samples the bench replays, or tests measure something else. */
public final class WavSourceTest {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    private static byte[] wav(int channels, int rate, int bits, short[] samples, boolean extraChunk) {
        int data = samples.length * 2;
        ByteBuffer buffer = ByteBuffer.allocate(44 + (extraChunk ? 12 : 0) + data).order(ByteOrder.LITTLE_ENDIAN);
        buffer.put("RIFF".getBytes(StandardCharsets.US_ASCII)).putInt(36 + data).put("WAVE".getBytes(StandardCharsets.US_ASCII));
        buffer.put("fmt ".getBytes(StandardCharsets.US_ASCII)).putInt(16).putShort((short) 1).putShort((short) channels)
            .putInt(rate).putInt(rate * channels * 2).putShort((short) (channels * 2)).putShort((short) bits);
        if (extraChunk) buffer.put("LIST".getBytes(StandardCharsets.US_ASCII)).putInt(3).put(new byte[] { 1, 2, 3 }).put((byte) 0);
        buffer.put("data".getBytes(StandardCharsets.US_ASCII)).putInt(data);
        for (short sample : samples) buffer.putShort(sample);
        return buffer.array();
    }

    public static void main(String[] args) throws Exception {
        File directory = Files.createTempDirectory("translater-wav-").toFile();
        try {
            File mono = new File(directory, "mono.wav");
            Files.write(mono.toPath(), wav(1, 16000, 16, new short[] { 1, 2, 3, 4, 5 }, true));
            try (WavSource source = WavSource.open(mono)) {
                short[] buffer = new short[3];
                check(source.read(buffer) == 3 && buffer[0] == 1 && buffer[2] == 3, "mono first block");
                check(source.read(buffer) == 2 && buffer[0] == 4 && buffer[1] == 5, "mono tail after skipping an odd chunk");
                check(source.read(buffer) == 0, "end of data");
            }

            File stereo = new File(directory, "stereo.wav");
            Files.write(stereo.toPath(), wav(2, 16000, 16, new short[] { 10, -10, 20, -20, 30, -30 }, false));
            try (WavSource source = WavSource.open(stereo)) {
                short[] buffer = new short[8];
                check(source.read(buffer) == 3 && buffer[0] == 10 && buffer[1] == 20 && buffer[2] == 30, "stereo uses channel 0");
            }

            File wrongRate = new File(directory, "rate.wav");
            Files.write(wrongRate.toPath(), wav(1, 44100, 16, new short[] { 1 }, false));
            boolean rejected = false;
            try (WavSource ignored = WavSource.open(wrongRate)) { /* must not open */ } catch (IOException error) { rejected = "UNSUPPORTED_WAV".equals(error.getMessage()); }
            check(rejected, "44.1 kHz accepted");

            File notWav = new File(directory, "text.wav");
            Files.write(notWav.toPath(), "hello, not a wav file at all".getBytes(StandardCharsets.US_ASCII));
            rejected = false;
            try (WavSource ignored = WavSource.open(notWav)) { /* must not open */ } catch (IOException error) { rejected = true; }
            check(rejected, "non-WAV accepted");
        } finally {
            try (java.util.stream.Stream<java.nio.file.Path> paths = Files.walk(directory.toPath())) {
                paths.sorted(java.util.Comparator.reverseOrder()).forEach(path -> path.toFile().delete());
            }
        }
    }
}
