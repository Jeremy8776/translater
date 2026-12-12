package com.translater.speech;

/** Different devices play together; the same device takes turns in order; abandoning a waiter starts nothing. */
public final class PlaybackTurnsTest {
    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    public static void main(String[] args) {
        PlaybackTurns turns = new PlaybackTurns();
        check(turns.request("speaker", "a"), "first on the speaker plays");
        check(turns.request("headphones", "b"), "headphones do not wait for the speaker");
        check(!turns.request("speaker", "c"), "second on the speaker waits");
        check(!turns.request("speaker", "d"), "third on the speaker waits");
        check("c".equals(turns.release("a")), "the next in line starts when the speaker frees up");
        check(turns.release("d") == null, "abandoning a waiter starts nothing");
        check(turns.release("c") == null, "an emptied line starts nothing");
        check(turns.release("b") == null, "headphones line empties");
        check(turns.release("unknown") == null, "an unknown id is ignored");
        check(turns.request("speaker", "e"), "an emptied device is free again");
        turns.clear();
        check(turns.request("speaker", "f"), "clear frees every device");
    }
}
