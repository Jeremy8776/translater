package com.translater.recognition;

/** A reply takes headphone audio when there is some and keeps the phone's when there is not, chunk by chunk. */
public final class HeadsetQueueTest {
    private static final int READ = 1600;
    private static final int BLOCK = 320;

    private static void check(boolean held, String what) { if (!held) throw new AssertionError(what); }

    private static void push(HeadsetQueue queue, int blocks, int value) {
        short[] block = new short[BLOCK];
        java.util.Arrays.fill(block, (short) value);
        for (int index = 0; index < blocks; index++) queue.push(block, BLOCK);
    }

    /** What the reply hears in one 100 ms read while the phone's microphone hears 0.5. */
    private static float read(HeadsetQueue queue) { return read(queue, true); }

    private static float read(HeadsetQueue queue, boolean begin) {
        float[] chunk = new float[READ];
        java.util.Arrays.fill(chunk, 0.5f);
        boolean taken = queue.take(chunk, READ, begin);
        for (float sample : chunk) check(sample == chunk[0], "one microphone per read");
        check(taken == (chunk[0] != 0.5f), "a refused read is left as the phone's");
        return chunk[0];
    }

    public static void main(String[] args) {
        float headset = 1000 / 32768.0f;
        HeadsetQueue queue = new HeadsetQueue();
        check(read(queue) == 0.5f, "the phone until the link is up");
        push(queue, 20, 0);
        push(queue, 5, 1);
        check(!queue.live() && read(queue) == 0.5f, "digital silence and single-bit blips are not a microphone");

        push(queue, 5, 1000);
        check(queue.live() && read(queue) == 0.5f, "live, but not started without a reserve");
        push(queue, 5, 1000);
        check(read(queue) == headset && read(queue) == headset, "then the headphones, with nothing skipped");
        check(read(queue) == 0.5f, "a late block falls back to the phone rather than to a gap");
        push(queue, 10, 1000);
        check(read(queue) == headset, "and it recovers");
        check(queue.used() == READ * 3L, "counted");

        // A headset that gates noise sends zeros between words; those belong to the reply.
        // The soundcore P30i sent 4.3 s of them while its wearer listened to the phone (22/12/2026).
        push(queue, 215, 0);
        check(queue.live() && read(queue) == headset && read(queue) == 0f, "a silent wearer is not a dead microphone");
        push(queue, 800, 0);
        check(!queue.live() && read(queue) == 0.5f, "twenty seconds of nothing is");
        push(queue, 10, 1000);
        check(queue.live() && read(queue) == headset, "sound brings it back, without the stale silence");

        // Mid-word the phone keeps the reply, and what the headphones heard meanwhile is not heard again later.
        HeadsetQueue waiting = new HeadsetQueue();
        for (int index = 0; index < 10; index++) { push(waiting, 5, 1000); check(read(waiting, false) == 0.5f, "not in the middle of a word"); }
        push(waiting, 10, 2000);
        check(read(waiting) == 2000 / 32768.0f, "then from the newest");
        push(waiting, 5, 2000);
        check(read(waiting, false) == 2000 / 32768.0f, "and once begun it goes on");

        // Stalled reader: bounded, and the newest audio wins.
        HeadsetQueue stalled = new HeadsetQueue();
        push(stalled, 300, 1000);
        push(stalled, HeadsetQueue.LONGEST / BLOCK, 2000);
        check(read(stalled) == 2000 / 32768.0f, "the oldest is dropped");

        // Headphones removed in the middle of a reply.
        stalled.close();
        push(stalled, 20, 1000);
        check(!stalled.live() && read(stalled) == 0.5f, "gone: the phone hears the rest at once");
    }
}
