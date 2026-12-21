package com.translater.recognition;

/** One press takes the audio from just before it to just after its release, and every press is answered once. */
public final class ReplyHoldTest {
    private static final int READ = 1600;
    private static long now = 10_000;

    private static void check(boolean held, String what) { if (!held) throw new AssertionError(what); }

    /** One 100 ms read whose samples all carry the same mark. */
    private static boolean read(ReplyHold button, float mark) {
        float[] chunk = new float[READ];
        java.util.Arrays.fill(chunk, mark);
        now += 100;
        return button.take(chunk, READ, now);
    }

    public static void main(String[] args) {
        ReplyHold button = new ReplyHold();
        check(!read(button, 1) && !read(button, 2) && button.finished() == null, "the room is not the wearer's");
        button.hold(true);
        long pressed = now;
        check(read(button, 3) && read(button, 4) && button.finished() == null, "held audio is the wearer's");
        button.hold(false);
        check(read(button, 5) && button.finished() == null, "the tail is still theirs");
        check(read(button, 6), "and the read that completes it");
        ReplyHold.Press press = button.finished();
        check(press != null && button.finished() == null, "one press, handed over once");
        check(press.samples.length == READ * 5 && press.samples[0] == 2 && press.samples[READ * 5 - 1] == 6, "the read before the press is kept, and no older one");
        check(press.toMs == now && press.fromMs == pressed - 100, "timed by when it was heard");
        check(!read(button, 7) && button.finished() == null, "then the room again");

        // A tap shorter than one read is still answered.
        button.hold(true); button.hold(false);
        check(read(button, 8), "the tap takes its read"); read(button, 9);
        check(button.finished() != null, "and is answered");

        // Pressed again inside the last tail: two presses, two answers.
        button.hold(true); read(button, 10); button.hold(false); read(button, 11);
        button.hold(true);
        check(read(button, 12), "the second press takes over");
        ReplyHold.Press first = button.finished();
        check(first != null && first.samples[first.samples.length - 1] == 11, "the first ends where the second began");
        button.hold(false); read(button, 13); read(button, 14);
        ReplyHold.Press second = button.finished();
        check(second != null && second.samples[0] == 12, "no audio is in both");

        // A forgotten button keeps a minute, and still holds the room back until it is let go.
        button.hold(true);
        for (int index = 0; index < 700; index++) check(read(button, 15), "still theirs");
        button.hold(false); read(button, 16); read(button, 17);
        check(button.finished().samples.length == ReplyHold.LONGEST, "no more than a minute is kept");
    }
}
