package com.translater.recognition;

/**
 * Whether someone in the room is talking right now, or the phone is, shared between recognition and playback.
 *
 * The phone yields to people as an interpreter would: when the voice detector hears speech during a
 * translation, playback pauses and resumes at the next gap. Talking over the next person masked their
 * first words in every S24 speaker trial (docs/FLUID_INTERPRETATION.md). The detector runs on the
 * echo-cancelled signal, so the phone's own voice does not trigger it.
 *
 * Invariants: speaking is written only by the running capture and the phone's part only by playback; readers may poll from any thread; cleared when
 * capture ends so a stopped session never leaves playback paused.
 */
public final class RoomActivity {
    private static volatile boolean speaking;

    /** How long the room and the output path go on sounding after the last audio handed over. */
    private static final long PHONE_TAIL_MS = 400;
    private static volatile long phoneUntil;

    /** Set while the headphones' call link carries sound, which is when a call-type track is heard in them and a music one is not. */
    private static volatile boolean callLink;

    private RoomActivity() { }

    public static boolean callLink() { return callLink; }

    static void callLink(boolean value) { callLink = value; }

    /** Playback, for every frame the phone's own speaker is given: a reply's open microphone must not hear it. */
    public static void phoneSpeaks() { phoneUntil = android.os.SystemClock.elapsedRealtime() + PHONE_TAIL_MS; }

    static boolean phoneSpeaking() { return android.os.SystemClock.elapsedRealtime() < phoneUntil; }

    public static boolean speaking() { return speaking; }

    static void set(boolean value) { speaking = value; }
}
