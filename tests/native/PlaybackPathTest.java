package com.translater.speech;

/** Headphone lines go over the call link while it is up, and never anywhere the room can hear. */
public final class PlaybackPathTest {
    private static void check(boolean held, String what) { if (!held) throw new AssertionError(what); }

    public static void main(String[] args) {
        for (boolean link : new boolean[] { true, false }) {
            check(PlaybackPath.choose("", false, link) == PlaybackPath.MUSIC, "nothing held: music quality");
            check(PlaybackPath.choose("own", false, link) == PlaybackPath.MUSIC, "the phone heard itself: carry on");
            check(PlaybackPath.choose("all", false, link) == PlaybackPath.WAIT && PlaybackPath.choose("all", true, link) == PlaybackPath.WAIT, "all: every line waits");
            check(PlaybackPath.choose("headphones", true, link) == PlaybackPath.MUSIC, "a reply is for the phone speaker");
        }
        check(PlaybackPath.choose("headphones", false, true) == PlaybackPath.CALL, "a headphone line uses the link");
        check(PlaybackPath.choose("headphones", false, false) == PlaybackPath.WAIT, "and waits without one");
        check(PlaybackPath.inHeadphones(7) && PlaybackPath.inHeadphones(26), "Bluetooth calls are private");
        check(!PlaybackPath.inHeadphones(1) && !PlaybackPath.inHeadphones(2), "the earpiece and the speaker are not");
    }
}
