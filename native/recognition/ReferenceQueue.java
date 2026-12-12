package com.translater.recognition;

import java.util.ArrayDeque;

/**
 * Playback frames held until the microphone audio that can contain their echo is processed.
 *
 * Handing AEC3 each frame when it was written to AudioTrack left the canceller reporting 0 dB for a
 * whole S24 session: the sound leaves the speaker an unknown output latency later. Frames here carry
 * their presentation time (AudioTrack timestamps) and are released against capture time (AudioRecord
 * timestamps) on the same monotonic clock, LEAD_NANOS ahead, so the canceller only has to find the
 * few milliseconds of acoustic path. Pure Java for the host test.
 *
 * Invariants: frames leave in the order pushed; frames presented more than STALE_NANOS before the
 * capture time are dropped rather than fed late; at most CAPACITY frames are held.
 */
final class ReferenceQueue {
    static final long LEAD_NANOS = 30_000_000L;
    static final long STALE_NANOS = 500_000_000L;
    static final int CAPACITY = 500;

    static final class Frame {
        final short[] samples;
        final int rate;
        final long presentNanos;

        Frame(short[] samples, int rate, long presentNanos) { this.samples = samples; this.rate = rate; this.presentNanos = presentNanos; }
    }

    interface Sink { void render(Frame frame); }

    private final ArrayDeque<Frame> frames = new ArrayDeque<>();
    private int dropped;

    synchronized void push(short[] samples, int rate, long presentNanos) {
        if (frames.size() >= CAPACITY) { frames.pollFirst(); dropped++; }
        frames.addLast(new Frame(samples, rate, presentNanos));
    }

    /** Release, in order, every frame due for a capture frame starting at captureNanos. */
    void releaseFor(long captureNanos, Sink sink) {
        while (true) {
            Frame frame;
            synchronized (this) {
                frame = frames.peekFirst();
                if (frame == null || frame.presentNanos > captureNanos + LEAD_NANOS) return;
                frames.pollFirst();
                if (frame.presentNanos < captureNanos - STALE_NANOS) { dropped++; continue; }
            }
            sink.render(frame);
        }
    }

    synchronized int dropped() { return dropped; }
}
