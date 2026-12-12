package com.translater.recognition;

import java.util.ArrayList;
import java.util.List;

/** The canceller must see each playback frame once, in order, just before the capture that can echo it. */
public final class ReferenceQueueTest {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    private static final long MS = 1_000_000L;

    public static void main(String[] args) {
        ReferenceQueue queue = new ReferenceQueue();
        for (int index = 0; index < 5; index++) queue.push(new short[] { (short) index }, 16000, 1000 * MS + index * 10 * MS);

        List<Short> seen = new ArrayList<>();
        queue.releaseFor(900 * MS, frame -> seen.add(frame.samples[0]));
        check(seen.isEmpty(), "nothing is released long before it sounds");

        queue.releaseFor(985 * MS, frame -> seen.add(frame.samples[0]));
        check(seen.equals(List.of((short) 0, (short) 1)), "frames within the lead are released in order: " + seen);

        queue.releaseFor(1010 * MS, frame -> seen.add(frame.samples[0]));
        check(seen.equals(List.of((short) 0, (short) 1, (short) 2, (short) 3, (short) 4)), "later capture releases the rest once: " + seen);

        ReferenceQueue late = new ReferenceQueue();
        late.push(new short[] { 7 }, 24000, 0);
        late.push(new short[] { 8 }, 24000, 2000 * MS);
        List<Short> kept = new ArrayList<>();
        late.releaseFor(2000 * MS, frame -> kept.add(frame.samples[0]));
        check(kept.equals(List.of((short) 8)) && late.dropped() == 1, "a frame presented long ago is dropped, not fed late: " + kept);

        ReferenceQueue full = new ReferenceQueue();
        for (int index = 0; index < ReferenceQueue.CAPACITY + 3; index++) full.push(new short[] { 1 }, 16000, index * 10 * MS);
        check(full.dropped() == 3, "capacity is bounded: " + full.dropped());
    }
}
