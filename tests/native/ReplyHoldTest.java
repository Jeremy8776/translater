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

        // Headphones: the press is announced once, so their microphone opens and closes with it, and the tail can grow.
        ReplyHold worn = new ReplyHold();
        read(worn, 1);
        check(!worn.busy() && !worn.began(), "nothing open");
        worn.hold(true);
        check(worn.busy(), "asked for before its first read");
        read(worn, 2);
        check(worn.began() && !worn.began(), "announced once");
        worn.tail(ReplyHold.HEADSET_TAIL);
        worn.hold(false);
        for (int index = 0; index < 4; index++) { read(worn, 3); check(worn.finished() == null, "a longer tail for late audio"); }
        read(worn, 3);
        check(worn.finished() != null && !worn.busy(), "then it ends");
        worn.hold(true); read(worn, 4); worn.hold(false); read(worn, 4); read(worn, 4);
        check(worn.finished() != null, "the next press has the short tail again");

        // Time limits are passed once, and only while the press is down.
        ReplyHold timed = new ReplyHold();
        timed.hold(true);
        int passed = 0;
        for (int index = 0; index < 30; index++) { read(timed, 5); if (timed.passed(ReplyHold.RATE, READ)) { passed++; check(timed.soFar().length == ReplyHold.RATE, "the audio so far"); } }
        check(passed == 1, "one crossing, seen " + passed);
        timed.hold(false); read(timed, 5);
        check(!timed.passed(ReplyHold.RATE, READ), "not after the release");

        // An open microphone is cut into replies; each keeps a little of the one before, and one release ends the last.
        ReplyHold open = new ReplyHold();
        check(open.cut(READ, 0) == null, "nothing to cut");
        open.hold(true);
        for (int index = 0; index < 10; index++) read(open, 6);
        check(open.began(), "begun by the wearer");
        check(open.cut(READ, 0).samples.length == READ * 10, "all of the first reply");
        check(!open.began() && open.finished() == null && open.busy(), "still open");
        for (int index = 0; index < 3; index++) read(open, 7);
        check(open.soFar().length == READ * 4 && open.soFar()[0] == open.soFar()[READ - 1], "the next, after what was kept");
        open.hold(false);
        check(open.cut(READ, 0) == null, "let go: the release ends it");
        read(open, 8); read(open, 8);
        check(open.finished() != null && !open.busy(), "and it ends once");

        // A finished phrase leaves from the front; everything after it stays, and so do the times.
        ReplyHold talking = new ReplyHold();
        talking.hold(true);
        for (int index = 1; index <= 10; index++) read(talking, index);
        check(talking.cutAt(0, now) == null && talking.cutAt(READ * 11, now) == null, "only inside what was heard");
        ReplyHold.Press phrase = talking.cutAt(READ * 4, now);
        check(phrase.samples.length == READ * 4 && phrase.samples[READ * 4 - 1] == 4, "the phrase");
        check(phrase.toMs == now - 600 && phrase.fromMs == now - 1000, "when it was said, not when it was cut");
        check(talking.soFar().length == READ * 6 && talking.soFar()[0] == 5 && talking.busy(), "the rest goes on");

        // A forgotten button keeps a minute, and still holds the room back until it is let go.
        button.hold(true);
        for (int index = 0; index < 700; index++) check(read(button, 15), "still theirs");
        button.hold(false); read(button, 16); read(button, 17);
        check(button.finished().samples.length == ReplyHold.LONGEST, "no more than a minute is kept");
    }
}
