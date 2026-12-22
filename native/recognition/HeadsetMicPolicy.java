package com.translater.recognition;

/**
 * Which headphone microphone hears a reply inside Listen.
 *
 * It must belong to the headphones being worn, so the order is the one OutputRoutePolicy plays translations in:
 * plugging a set in is a deliberate act. A worn set with no microphone answers NONE and the phone hears the reply,
 * rather than another connected set lying in its case.
 *
 * Types mirror android.media.AudioDeviceInfo constants so the policy runs off-device.
 */
final class HeadsetMicPolicy {
    static final int NONE = 0;
    static final int WIRED_HEADSET = 3;
    static final int WIRED_HEADPHONES = 4;
    static final int BLUETOOTH_SCO = 7;
    static final int BLUETOOTH_A2DP = 8;
    static final int USB_HEADSET = 22;
    static final int HEARING_AID = 23;
    static final int BLE_HEADSET = 26;

    /** Output worn, then the input type its microphone has. */
    private static final int[][] WORN = {
        { WIRED_HEADPHONES, NONE }, { WIRED_HEADSET, WIRED_HEADSET }, { USB_HEADSET, USB_HEADSET },
        { BLE_HEADSET, BLE_HEADSET }, { BLUETOOTH_A2DP, BLUETOOTH_SCO }, { HEARING_AID, NONE },
    };

    private HeadsetMicPolicy() { }

    /** The input type to record from, given the connected outputs, or NONE for the phone's own microphone. */
    static int micFor(int[] outputs) {
        for (int[] pair : WORN) for (int output : outputs) if (output == pair[0]) return pair[1];
        return NONE;
    }

    /**
     * The microphone for one reply. A tapped reply never opens a Bluetooth link: on the S24 with soundcore P30i
     * (22/12/2026) the link took 1.2 to 1.7 s, and no tap reached the phone while it was up, so the reply could not be
     * finished by a tap. The phone's microphone is already recording, so it starts at once and taps keep arriving.
     */
    static int forReply(int[] outputs, boolean tapped) {
        int mic = micFor(outputs);
        return tapped && needsLink(mic) ? NONE : mic;
    }

    /** Whether any headphones are connected, with a microphone or without. */
    static boolean worn(int[] outputs) {
        for (int[] pair : WORN) for (int output : outputs) if (output == pair[0]) return true;
        return false;
    }

    /** Bluetooth microphones only work over a call-type link, which must be opened and closed for each reply. */
    static boolean needsLink(int mic) { return mic == BLUETOOTH_SCO || mic == BLE_HEADSET; }
}
