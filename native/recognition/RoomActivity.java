package com.translater.recognition;

/**
 * Whether someone in the room is talking right now, shared between recognition and playback.
 *
 * The phone yields to people as an interpreter would: when the voice detector hears speech during a
 * translation, playback pauses and resumes at the next gap. Talking over the next person masked their
 * first words in every S24 speaker trial (docs/FLUID_INTERPRETATION.md). The detector runs on the
 * echo-cancelled signal, so the phone's own voice does not trigger it.
 *
 * Invariants: written only by the running capture; readers may poll from any thread; cleared when
 * capture ends so a stopped session never leaves playback paused.
 */
public final class RoomActivity {
    private static volatile boolean speaking;

    private RoomActivity() { }

    public static boolean speaking() { return speaking; }

    static void set(boolean value) { speaking = value; }
}
