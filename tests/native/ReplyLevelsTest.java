package com.translater.recognition;

/** Levels are told apart by microphone and by who was talking, and only what was heard is listed. */
public final class ReplyLevelsTest {
    private static void check(boolean held, String what) { if (!held) throw new AssertionError(what); }

    /** This many reads of a steady signal at this level. */
    private static void hear(ReplyLevels levels, int microphone, int who, int dBFS, int reads) {
        float[] chunk = new float[1600];
        java.util.Arrays.fill(chunk, (float) Math.pow(10, dBFS / 20.0));
        for (int index = 0; index < reads; index++) levels.add(microphone, who, chunk, chunk.length);
    }

    public static void main(String[] args) {
        ReplyLevels levels = new ReplyLevels();
        hear(levels, ReplyEnd.HEADPHONES, ReplyLevels.WEARER, -30, 10);
        // The wearer talks over most of what the phone says; its quiet end is the phone alone.
        hear(levels, ReplyEnd.HEADPHONES, ReplyLevels.PHONE, -50, 2);
        hear(levels, ReplyEnd.HEADPHONES, ReplyLevels.PHONE, -30, 8);
        hear(levels, ReplyEnd.PHONE, ReplyLevels.NOBODY, -200, 1);
        String summary = levels.summary();
        check(summary.equals("headphones, wearer -30/-30/-30 dBFS in 10, phone talking -50/-30/-30 dBFS in 10; phone, nobody -120/-120/-120 dBFS in 1"), summary);
    }
}
