package com.translater.speech;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * A RIFF WAV reduced to what playback needs: rate, channel count and interleaved 16-bit samples.
 * Pure Java so it can be tested on the host; PcmPlayer uses it for synthesised utterances.
 *
 * encode() writes the same form for a voice the app synthesises itself, so both engines play down one path.
 *
 * parse() returns null for anything but 16-bit PCM with one or two channels, so the caller can fall back to
 * a player that handles other encodings. Streaming engines may leave the data size unset (0 or -1);
 * then the rest of the file is taken, trimmed to whole frames.
 */
final class WavPcm {
    final int rate;
    final int channels;
    final short[] samples;

    private WavPcm(int rate, int channels, short[] samples) {
        this.rate = rate;
        this.channels = channels;
        this.samples = samples;
    }

    /** Mono float samples in -1..1 as a 16-bit WAV, clipped rather than wrapped when a model overshoots. */
    static byte[] encode(float[] samples, int rate) {
        ByteBuffer buffer = ByteBuffer.allocate(44 + samples.length * 2).order(ByteOrder.LITTLE_ENDIAN);
        buffer.putInt(0x46464952).putInt(36 + samples.length * 2).putInt(0x45564157); // "RIFF", "WAVE"
        buffer.putInt(0x20746d66).putInt(16).putShort((short) 1).putShort((short) 1).putInt(rate).putInt(rate * 2)
            .putShort((short) 2).putShort((short) 16); // "fmt "
        buffer.putInt(0x61746164).putInt(samples.length * 2); // "data"
        for (float sample : samples) buffer.putShort((short) Math.round(Math.max(-1f, Math.min(1f, sample)) * 32767f));
        return buffer.array();
    }

    /** Quieter than this, -50 dBFS, is a voice engine's silence. */
    private static final int SILENCE = 100;

    /** The same speech without the silence around it, but for a breath: 40 ms before and 120 ms after. All of it when it is all silence. */
    WavPcm trimmed() {
        int first = 0, last = samples.length - 1;
        while (first <= last && Math.abs(samples[first]) < SILENCE) first++;
        while (last > first && Math.abs(samples[last]) < SILENCE) last--;
        if (first > last) return this;
        int frames = samples.length / channels;
        int from = Math.max(0, first / channels - rate / 25), to = Math.min(frames, last / channels + 1 + rate * 3 / 25);
        return new WavPcm(rate, channels, java.util.Arrays.copyOfRange(samples, from * channels, to * channels));
    }

    static WavPcm parse(byte[] bytes) {
        if (bytes == null || bytes.length < 12) return null;
        ByteBuffer buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        if (buffer.getInt(0) != 0x46464952 || buffer.getInt(8) != 0x45564157) return null; // "RIFF", "WAVE"
        int format = 0, channels = 0, rate = 0, bits = 0;
        int position = 12;
        while (position + 8 <= bytes.length) {
            int id = buffer.getInt(position);
            int size = buffer.getInt(position + 4);
            int body = position + 8;
            if (id == 0x20746d66 && size >= 16 && body + 16 <= bytes.length) { // "fmt "
                format = buffer.getShort(body) & 0xffff;
                channels = buffer.getShort(body + 2);
                rate = buffer.getInt(body + 4);
                bits = buffer.getShort(body + 14);
            } else if (id == 0x61746164) { // "data"
                if (format != 1 || bits != 16 || channels < 1 || channels > 2 || rate < 8000) return null;
                int available = bytes.length - body;
                int length = (size <= 0 || size > available ? available : size) / 2 / channels * channels;
                short[] samples = new short[length];
                ByteBuffer.wrap(bytes, body, length * 2).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(samples);
                return new WavPcm(rate, channels, samples);
            }
            if (size < 0) return null;
            position = body + size + (size & 1);
        }
        return null;
    }
}
