package com.translater.speech;

/**
 * How a line plays while the wearer replies. An open headphone microphone needs a call link, and that link silences
 * music playback, so a headphone line goes over the call instead: at call quality, but at once. Before, it waited
 * until the microphone was closed, which can be minutes.
 *
 * Pure, so it is testable off-device. Invariant: a line for the headphones never takes the call path without the link,
 * because Android would then play the wearer's private line from the phone itself.
 */
final class PlaybackPath {
    /** What the wearer's reply holds back: everything, or music playback in the headphones. */
    static final String ALL = "all", HEADPHONES = "headphones";
    static final int WAIT = 0, MUSIC = 1, CALL = 2;

    private static final int WIRED_HEADSET = 3, BLUETOOTH_CALL = 7, USB_HEADSET = 22, BLE_HEADSET = 26;

    private PlaybackPath() { }

    /** held is what PcmPlayer.hold was given; reply is one of the wearer's own, said on the phone speaker; link is whether the call link carries sound. */
    static int choose(String held, boolean reply, boolean link) {
        if (ALL.equals(held)) return WAIT;
        if (!HEADPHONES.equals(held) || reply) return MUSIC;
        // shortcut: a wired microphone needs no link, so its headphone lines still wait. Upgrade if one is ever used.
        return link ? CALL : WAIT;
    }

    /** Whether Android really sent a call-type line to the headphones, by its output type. */
    static boolean inHeadphones(int type) { return type == WIRED_HEADSET || type == BLUETOOTH_CALL || type == USB_HEADSET || type == BLE_HEADSET; }
}
