package com.translater.speech;

/**
 * Which output device plays a translation.
 *
 * The wearer ("You") hears the other party translated into their language through headphones;
 * the other party hears the wearer translated through the phone speaker. Headphones are not
 * required: with none connected, the wearer's translations fall back to the phone speaker.
 *
 * Types mirror android.media.AudioDeviceInfo constants so the policy is testable off-device.
 * When several headphones are connected, a plugged-in wired or USB set is treated as the one
 * being worn, because plugging one in is a deliberate act.
 */
public final class OutputRoutePolicy {
    static final int BUILTIN_SPEAKER = 2;
    static final int WIRED_HEADSET = 3;
    static final int WIRED_HEADPHONES = 4;
    static final int BLUETOOTH_A2DP = 8;
    static final int USB_HEADSET = 22;
    static final int HEARING_AID = 23;
    static final int BLE_HEADSET = 26;

    private static final int[] WEARER_ORDER = { WIRED_HEADPHONES, WIRED_HEADSET, USB_HEADSET, BLE_HEADSET, BLUETOOTH_A2DP, HEARING_AID };

    /** "earbuds-private" with no headphones connected: play nothing rather than fall back to the speaker. */
    public static final int NONE = -2;

    /** The wearer's reply inside Listen: always the phone speaker, like "speaker", whatever headphones are connected. */
    public static final String REPLY = "reply";

    private OutputRoutePolicy() { }

    /**
     * Index of the output to prefer for "earbuds" or "speaker", or -1 to let Android choose.
     * "earbuds-private" is used when the phone speaker is switched off: headphones only, else NONE.
     */
    public static int choose(int[] types, String destination) {
        if ("earbuds-private".equals(destination)) {
            for (int wanted : WEARER_ORDER) {
                for (int index = 0; index < types.length; index++) if (types[index] == wanted) return index;
            }
            return NONE;
        }
        if ("earbuds".equals(destination)) {
            for (int wanted : WEARER_ORDER) {
                for (int index = 0; index < types.length; index++) if (types[index] == wanted) return index;
            }
        }
        for (int index = 0; index < types.length; index++) if (types[index] == BUILTIN_SPEAKER) return index;
        return -1;
    }

    /**
     * Whether playback on this output reaches the phone's microphones, so the echo canceller must receive
     * it as reference. Headphones do not; feeding their audio would also interleave a second stream into
     * the canceller's single reference while the speaker plays. Unknown outputs count as audible.
     */
    public static boolean feedsEchoReference(int type) {
        for (int wearer : WEARER_ORDER) if (type == wearer) return false;
        return true;
    }

    /**
     * As above for one line. A "reply" (Listen's hold to reply) sounds on the phone speaker but is never given to
     * the canceller: on S24 recordings the canceller left enough of the phone's Chinese to be recognised as
     * different Chinese, while untouched audio is recognised as what was said and removed by its words
     * (src/services/replyEcho.ts). Without a reference it is not ducked either, which its own echo would trigger.
     */
    public static boolean feedsEchoReference(int type, String destination) {
        return !REPLY.equals(destination) && feedsEchoReference(type);
    }

    /** A person-readable name for the route Android actually used. */
    public static String describe(int type) {
        switch (type) {
            case BUILTIN_SPEAKER: return "phone speaker";
            case WIRED_HEADSET: case WIRED_HEADPHONES: return "wired headphones";
            case BLUETOOTH_A2DP: return "Bluetooth headphones";
            case BLE_HEADSET: return "Bluetooth LE headphones";
            case USB_HEADSET: return "USB headphones";
            case 7: return "Bluetooth headphones, by call";
            case HEARING_AID: return "hearing aid";
            default: return "output type " + type;
        }
    }
}
