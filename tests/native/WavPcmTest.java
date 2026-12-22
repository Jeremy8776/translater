package com.translater.speech;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;

/** Playback hands these samples to the echo canceller, so a misread WAV would cancel the wrong signal. */
public final class WavPcmTest {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    private static byte[] wav(int format, int channels, int rate, int bits, short[] samples, boolean extraChunk, int declaredData) {
        int data = samples.length * 2;
        ByteBuffer buffer = ByteBuffer.allocate(44 + (extraChunk ? 12 : 0) + data).order(ByteOrder.LITTLE_ENDIAN);
        buffer.put("RIFF".getBytes(StandardCharsets.US_ASCII)).putInt(36 + data).put("WAVE".getBytes(StandardCharsets.US_ASCII));
        buffer.put("fmt ".getBytes(StandardCharsets.US_ASCII)).putInt(16).putShort((short) format).putShort((short) channels)
            .putInt(rate).putInt(rate * channels * bits / 8).putShort((short) (channels * bits / 8)).putShort((short) bits);
        if (extraChunk) buffer.put("LIST".getBytes(StandardCharsets.US_ASCII)).putInt(3).put(new byte[] { 1, 2, 3 }).put((byte) 0);
        buffer.put("data".getBytes(StandardCharsets.US_ASCII)).putInt(declaredData);
        for (short sample : samples) buffer.putShort(sample);
        return buffer.array();
    }

    public static void main(String[] args) {
        short[] tone = { 100, -200, 300, -400, 500 };
        WavPcm mono = WavPcm.parse(wav(1, 1, 22050, 16, tone, true, tone.length * 2));
        check(mono != null && mono.rate == 22050 && mono.channels == 1, "mono header after an odd-sized chunk");
        check(mono.samples.length == 5 && mono.samples[0] == 100 && mono.samples[4] == 500, "mono samples");

        WavPcm stereo = WavPcm.parse(wav(1, 2, 24000, 16, new short[] { 1, -1, 2, -2, 3 }, false, 10));
        check(stereo != null && stereo.channels == 2 && stereo.samples.length == 4, "stereo trimmed to whole frames");

        WavPcm streamed = WavPcm.parse(wav(1, 1, 16000, 16, tone, false, 0));
        check(streamed != null && streamed.samples.length == 5, "unset data size takes the rest of the file");
        WavPcm unknown = WavPcm.parse(wav(1, 1, 16000, 16, tone, false, -1));
        check(unknown != null && unknown.samples.length == 5, "data size of -1 takes the rest of the file");

        check(WavPcm.parse(wav(3, 1, 16000, 32, new short[] { 0, 0 }, false, 4)) == null, "float WAV rejected");
        check(WavPcm.parse(wav(1, 1, 16000, 8, new short[] { 0 }, false, 2)) == null, "8-bit WAV rejected");
        check(WavPcm.parse(wav(1, 6, 48000, 16, new short[] { 0 }, false, 2)) == null, "surround rejected");
        check(WavPcm.parse("not a wav file at all".getBytes(StandardCharsets.US_ASCII)) == null, "non-WAV rejected");
        check(WavPcm.parse(new byte[4]) == null, "truncated file rejected");

        short[] padded = new short[48000];
        for (int index = 16000; index < 32000; index++) padded[index] = 5000;
        WavPcm line = WavPcm.parse(wav(1, 1, 16000, 16, padded, false, padded.length * 2)).trimmed();
        check(line.samples.length == 640 + 16000 + 1920 && line.samples[639] == 0 && line.samples[640] == 5000, "only a breath of silence is kept around the speech");
        WavPcm pair = WavPcm.parse(wav(1, 2, 16000, 16, padded, false, padded.length * 2)).trimmed();
        check(pair.samples.length == 2 * (640 + 8000 + 1920) && pair.samples[1279] == 0 && pair.samples[1280] == 5000, "whole frames in stereo");
        check(WavPcm.parse(wav(1, 1, 16000, 16, new short[500], false, 1000)).trimmed().samples.length == 500, "silence is left as it is");

        WavPcm written = WavPcm.parse(WavPcm.encode(new float[] { 0f, 0.25f, -0.25f, 2f, -2f }, 16000));
        check(written != null && written.rate == 16000 && written.channels == 1 && written.samples.length == 5, "an encoded voice reads back");
        check(written.samples[1] == 8192 && written.samples[2] == -8192, "encoded samples keep their level");
        check(written.samples[3] == 32767 && written.samples[4] == -32767, "an overshoot is clipped, not wrapped");
    }
}
