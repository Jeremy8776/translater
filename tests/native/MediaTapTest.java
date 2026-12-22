package com.translater.recognition;

/** Every play and pause code is one tap; releases, repeats, echoes of the same tap and other buttons are none. */
public final class MediaTapTest {
    private static void check(boolean held, String what) { if (!held) throw new AssertionError(what); }

    public static void main(String[] args) {
        long now = 5;
        for (int key : new int[] { MediaTap.HEADSETHOOK, MediaTap.PLAY_PAUSE, MediaTap.PLAY, MediaTap.PAUSE }) {
            check(new MediaTap().pressed(key, MediaTap.DOWN, 0, now), "code " + key);
        }
        MediaTap taps = new MediaTap();
        check(!taps.pressed(87, MediaTap.DOWN, 0, now) && !MediaTap.handles(87), "next is not a tap");
        check(!taps.pressed(MediaTap.PLAY, 1, 0, now), "nor a release");
        check(!taps.pressed(MediaTap.PLAY, MediaTap.DOWN, 1, now), "nor a long press repeating");
        check(taps.pressed(MediaTap.PLAY, MediaTap.DOWN, 0, now), "none of which used up the real one");
        check(!taps.pressed(MediaTap.PAUSE, MediaTap.DOWN, 0, now + 300), "play then pause from one touch is one tap");
        check(!taps.accept(now + 400), "and so is the link closing with it");
        check(taps.pressed(MediaTap.PAUSE, MediaTap.DOWN, 0, now + MediaTap.SETTLE), "the next tap counts");
        taps.settle(now + 5000);
        check(!taps.pressed(MediaTap.PLAY, MediaTap.DOWN, 0, now + 5300), "headphones resuming by themselves are not a tap");
        check(taps.pressed(MediaTap.PLAY, MediaTap.DOWN, 0, now + 5000 + MediaTap.SETTLE), "the wearer is");
    }
}
