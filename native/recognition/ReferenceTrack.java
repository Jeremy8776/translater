package com.translater.recognition;

import java.util.ArrayDeque;
import java.util.Iterator;

/**
 * The app's own playback, laid on the capture timeline for the replay recording.
 *
 * The echo canceller only needs each playback frame shortly before the microphone audio that holds its
 * echo. The recording needs more: the reference at the exact time it sounded, at the capture rate, so
 * a desktop bench can measure the echo path from the loudspeaker to each microphone
 * (docs/S24_RECORDING_PLAN.md). Playback pushes 10 ms frames stamped with when they leave the speaker;
 * the capture thread asks for the samples covering each read and gets silence where nothing played.
 *
 * Invariants: pure Java for the host test; frames are mono 16-bit at any rate and are resampled to RATE
 * by linear interpolation; a frame that ends before the window asked for is dropped, so a frame pushed
 * after its time has passed is counted as late and never written out of place; at most CAPACITY frames
 * are held. shortcut: linear interpolation aliases above 8 kHz from 24 kHz speech, which is fine for
 * echo-path estimation in the speech band; use a polyphase filter if the bench needs the full band.
 */
final class ReferenceTrack {
    static final int RATE = 16000;
    static final int CAPACITY = 500;

    private static volatile ReferenceTrack active;

    private static final class Frame {
        final short[] samples;
        final int rate;
        final long startNanos;

        Frame(short[] samples, int rate, long startNanos) { this.samples = samples; this.rate = rate; this.startNanos = startNanos; }

        long endNanos() { return startNanos + samples.length * 1_000_000_000L / rate; }
    }

    private final ArrayDeque<Frame> frames = new ArrayDeque<>();
    private long servedUntil = Long.MIN_VALUE;
    private int late;

    /** Make this track receive playback; null stops collecting. */
    static void setActive(ReferenceTrack track) { active = track; }

    static void clearActive(ReferenceTrack track) { if (active == track) active = null; }

    /** Playback thread: a frame and the System.nanoTime it leaves the speaker. Ignored when no recording wants it. */
    static void offer(short[] samples, int rate, long presentNanos) {
        ReferenceTrack track = active;
        if (track != null && rate >= 8000 && samples.length > 0) track.push(samples.clone(), rate, presentNanos);
    }

    synchronized void push(short[] samples, int rate, long presentNanos) {
        Frame frame = new Frame(samples, rate, presentNanos);
        if (frame.endNanos() <= servedUntil) { late++; return; }
        if (frames.size() >= CAPACITY) { frames.pollFirst(); late++; }
        frames.addLast(frame);
    }

    /**
     * Capture thread: the reference for count samples at RATE starting at captureNanos, as floats in
     * [-1, 1). Samples where nothing was playing are zero.
     */
    synchronized float[] fill(long captureNanos, int count) {
        float[] out = new float[Math.max(count, 0)];
        long windowEnd = captureNanos + count * 1_000_000_000L / RATE;
        for (Iterator<Frame> each = frames.iterator(); each.hasNext(); ) {
            Frame frame = each.next();
            if (frame.endNanos() <= captureNanos) { each.remove(); continue; }
            if (frame.startNanos >= windowEnd) continue;
            for (int index = 0; index < count; index++) {
                double position = (captureNanos + index * 1_000_000_000L / RATE - frame.startNanos) * (double) frame.rate / 1e9;
                if (position < 0 || position >= frame.samples.length) continue;
                int below = (int) position;
                int above = Math.min(below + 1, frame.samples.length - 1);
                double fraction = position - below;
                out[index] += (float) ((frame.samples[below] * (1 - fraction) + frame.samples[above] * fraction) / 32768.0);
            }
        }
        servedUntil = Math.max(servedUntil, windowEnd);
        return out;
    }

    /** Frames that arrived after their time had been written, or overflowed; a sign of misaligned clocks. */
    synchronized int late() { return late; }
}
