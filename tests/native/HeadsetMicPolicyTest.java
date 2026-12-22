package com.translater.recognition;

/** Types: 1 earpiece, 2 speaker, 3 wired headset, 4 wired headphones, 7 call Bluetooth, 8 music Bluetooth, 22 USB, 23 hearing aid, 26 LE. */
public final class HeadsetMicPolicyTest {
    private static void expect(int wanted, int... outputs) {
        int mic = HeadsetMicPolicy.micFor(outputs);
        if (mic != wanted) throw new AssertionError(java.util.Arrays.toString(outputs) + " gave " + mic + ", not " + wanted);
    }

    private static void check(boolean held, String what) { if (!held) throw new AssertionError(what); }

    public static void main(String[] args) {
        expect(HeadsetMicPolicy.NONE, 1, 2);
        expect(7, 1, 2, 7, 8);
        expect(26, 2, 26);
        expect(3, 2, 3);
        expect(22, 2, 22, 8, 7);
        // The wearer has the wired set in; the Bluetooth one is in its case.
        expect(HeadsetMicPolicy.NONE, 2, 4, 7, 8);
        expect(3, 2, 8, 7, 3);
        expect(HeadsetMicPolicy.NONE, 2, 23);
        // A car kit or watch that only takes calls is not headphones.
        expect(HeadsetMicPolicy.NONE, 2, 7);
        check(HeadsetMicPolicy.needsLink(7) && HeadsetMicPolicy.needsLink(26), "Bluetooth needs a call link");
        check(!HeadsetMicPolicy.needsLink(3) && !HeadsetMicPolicy.needsLink(22), "a plug does not");
        int[] bluetooth = { 1, 2, 7, 8 };
        check(HeadsetMicPolicy.forReply(bluetooth, false) == 7, "the screen button uses the Bluetooth microphone");
        check(HeadsetMicPolicy.forReply(bluetooth, true) == HeadsetMicPolicy.NONE, "a tap never opens a call link");
        check(HeadsetMicPolicy.forReply(new int[] { 2, 26 }, true) == HeadsetMicPolicy.NONE, "nor for LE");
        check(HeadsetMicPolicy.forReply(new int[] { 2, 3 }, true) == 3, "a wired microphone opens at once, so a tap keeps it");
        check(HeadsetMicPolicy.worn(new int[] { 2, 4 }) && !HeadsetMicPolicy.worn(new int[] { 1, 2, 7 }), "worn");
    }
}
