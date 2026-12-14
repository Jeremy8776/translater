package com.translater.recognition;

/** The recording's playback channel must sit where the sound was, at the capture rate, and never out of place. */
public final class ReferenceTrackTest {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    private static final long MS = 1_000_000L;

    private static short[] constant(int length, int value) {
        short[] samples = new short[length];
        java.util.Arrays.fill(samples, (short) value);
        return samples;
    }

    public static void main(String[] args) {
        // A 16 kHz frame 5 ms into a 20 ms capture window lands 80 samples in and lasts 160 samples.
        ReferenceTrack track = new ReferenceTrack();
        track.push(constant(160, 16384), 16000, 1005 * MS);
        float[] window = track.fill(1000 * MS, 320);
        check(window[79] == 0f, "silence before playback starts");
        check(window[80] == 0.5f && window[239] == 0.5f, "playback in place: " + window[80] + ", " + window[239]);
        check(window[240] == 0f, "silence after playback ends");

        // 24 kHz playback (the app's voices) is resampled: 10 ms frames back to back give 10 ms at 16 kHz each, no gaps.
        ReferenceTrack resampled = new ReferenceTrack();
        resampled.push(constant(240, 8192), 24000, 2000 * MS);
        resampled.push(constant(240, 8192), 24000, 2010 * MS);
        float[] joined = resampled.fill(2000 * MS, 320);
        for (int index = 0; index < 320; index++) check(joined[index] == 0.25f, "no gap or click at sample " + index + ": " + joined[index]);

        // A frame spanning two reads is split between them.
        ReferenceTrack split = new ReferenceTrack();
        split.push(constant(160, 16384), 16000, 3005 * MS);
        float[] first = split.fill(3000 * MS, 160);
        float[] second = split.fill(3010 * MS, 160);
        check(first[79] == 0f && first[80] == 0.5f && first[159] == 0.5f, "first half in the first read");
        check(second[0] == 0.5f && second[79] == 0.5f && second[80] == 0f, "second half in the next read");

        // A frame that arrives after its time was written is counted, not written late.
        split.push(constant(160, 16384), 16000, 3000 * MS);
        check(split.late() == 1, "late frame counted: " + split.late());
        check(split.fill(3020 * MS, 160)[0] == 0f, "late frame not written");

        // Nothing is collected unless a recording made the track active.
        ReferenceTrack idle = new ReferenceTrack();
        ReferenceTrack.offer(constant(160, 16384), 16000, 4000 * MS);
        check(idle.fill(4000 * MS, 160)[0] == 0f, "inactive track ignores playback");
        ReferenceTrack.setActive(idle);
        ReferenceTrack.offer(constant(160, 16384), 16000, 5000 * MS);
        ReferenceTrack.clearActive(idle);
        ReferenceTrack.offer(constant(160, 16384), 16000, 5010 * MS);
        float[] heard = idle.fill(5000 * MS, 320);
        check(heard[0] == 0.5f && heard[159] == 0.5f && heard[160] == 0f, "only playback while active is kept");
    }
}
