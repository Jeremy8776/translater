package com.translater.speech;

/** Wearer translations use headphones when present and the speaker otherwise; the other party always gets the speaker. */
public final class OutputRoutePolicyTest {
    private static void expect(int expected, int[] types, String destination) {
        int actual = OutputRoutePolicy.choose(types, destination);
        if (actual != expected) throw new AssertionError(destination + " " + java.util.Arrays.toString(types) + " chose " + actual);
    }

    public static void main(String[] args) {
        int speaker = OutputRoutePolicy.BUILTIN_SPEAKER;
        int bluetooth = OutputRoutePolicy.BLUETOOTH_A2DP;
        int wired = OutputRoutePolicy.WIRED_HEADPHONES;
        expect(1, new int[] { speaker, bluetooth }, "earbuds");
        expect(0, new int[] { speaker, bluetooth }, "speaker");
        expect(0, new int[] { speaker }, "earbuds");
        expect(2, new int[] { speaker, bluetooth, wired }, "earbuds");
        expect(1, new int[] { 7, speaker }, "speaker");
        expect(-1, new int[] { }, "earbuds");
        expect(-1, new int[] { bluetooth }, "speaker");
        // Speaker switched off: headphones when worn, otherwise nothing plays rather than the phone speaker.
        expect(1, new int[] { speaker, bluetooth }, "earbuds-private");
        expect(OutputRoutePolicy.NONE, new int[] { speaker }, "earbuds-private");
        expect(OutputRoutePolicy.NONE, new int[] { }, "earbuds-private");
        if (!OutputRoutePolicy.describe(bluetooth).equals("Bluetooth headphones")) throw new AssertionError("describe");
        // Only output the microphones can hear feeds the echo canceller.
        if (!OutputRoutePolicy.feedsEchoReference(speaker)) throw new AssertionError("speaker feeds echo reference");
        if (!OutputRoutePolicy.feedsEchoReference(7)) throw new AssertionError("unknown output counts as audible");
        if (OutputRoutePolicy.feedsEchoReference(bluetooth) || OutputRoutePolicy.feedsEchoReference(wired)) throw new AssertionError("headphones do not feed echo reference");
        // A reply inside Listen is for the room whatever is worn, and is never given to the echo canceller.
        expect(0, new int[] { speaker, bluetooth, wired }, OutputRoutePolicy.REPLY);
        // Ordering at a counter: replying works with no headphones connected.
        expect(0, new int[] { speaker }, OutputRoutePolicy.REPLY);
        if (OutputRoutePolicy.feedsEchoReference(speaker, OutputRoutePolicy.REPLY)) throw new AssertionError("a reply is not echo reference");
        if (!OutputRoutePolicy.feedsEchoReference(speaker, "speaker") || OutputRoutePolicy.feedsEchoReference(bluetooth, "earbuds")) throw new AssertionError("other lines are unchanged");
    }
}
