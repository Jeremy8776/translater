package com.translater.recognition;

/** A tapped reply ends soon after the wearer stops, and at no other time. */
public final class ReplyEndTest {
    private static final float WEARER = 0.05f;
    private static final float ROOM = 0.005f;
    private static final float HUSH = 0.0005f;

    private static void check(boolean held, String what) { if (!held) throw new AssertionError(what); }

    /** A detector that calls anything louder than a hush speech, near or far, as Silero does, and digital silence too. */
    private static ReplyEnd open() { return new ReplyEnd(window -> Math.abs(window[0]) > HUSH || window[0] == 0, new float[2]); }

    /** Say something this loud, in 100 ms reads; returns the ms into it of the wanted decision, or -1, failing on any other. */
    private static int hear(ReplyEnd reply, float loud, int ms, int wanted) {
        int at = -1;
        for (int passed = 100; passed <= ms; passed += 100) {
            float[] chunk = new float[1600];
            java.util.Arrays.fill(chunk, loud);
            int decided = reply.hear(chunk, chunk.length, ReplyEnd.PHONE);
            // A recogniser that finds nothing, as on every tap where nothing is said.
            if (decided == ReplyEnd.UNSURE && wanted != ReplyEnd.UNSURE) { reply.answered(false); continue; }
            if (decided == wanted && wanted != ReplyEnd.NOTHING) { check(at < 0, "decided once"); at = passed; }
            else check(decided == ReplyEnd.NOTHING || (wanted == ReplyEnd.DONE && decided == ReplyEnd.PAUSED && at < 0), "unexpected decision " + decided);
        }
        return at;
    }

    public static void main(String[] args) {
        ReplyEnd plain = open();
        hear(plain, HUSH, 3000, ReplyEnd.NOTHING);
        hear(plain, WEARER, 2000, ReplyEnd.NOTHING);
        check(!plain.paused() && !plain.over(), "still talking");
        int end = hear(plain, HUSH, 3000, ReplyEnd.DONE);
        check(end >= 600 && end <= 900, "ended " + end + " ms after the last word");
        check(plain.paused() && plain.over(), "and stays ended");

        // A pause inside a sentence offers an early decode and ends nothing; going on takes it back.
        ReplyEnd thinking = open();
        hear(thinking, WEARER, 1000, ReplyEnd.NOTHING);
        check(hear(thinking, HUSH, 500, ReplyEnd.PAUSED) >= 300, "a pause worth decoding");
        check(thinking.paused() && !thinking.over(), "paused, not over");
        hear(thinking, WEARER, 500, ReplyEnd.NOTHING);
        check(!thinking.paused(), "the early words are out of date");
        check(hear(thinking, HUSH, 1000, ReplyEnd.DONE) > 0, "then it ends");
        hear(thinking, WEARER, 300, ReplyEnd.NOTHING);
        check(!thinking.over(), "a word after the end is not to be dropped");

        // The next reply into the same microphone knows the wearer's level, so talk 20 dB below does not start one.
        ReplyEnd next = new ReplyEnd(window -> Math.abs(window[0]) > HUSH, thinking.loudest());
        hear(next, ROOM, 3000, ReplyEnd.NOTHING);
        check(!next.spoken() && java.util.Arrays.equals(next.loudest(), thinking.loudest()), "the family is not the wearer");
        hear(next, WEARER, 1000, ReplyEnd.NOTHING);
        check(hear(next, ROOM, 1000, ReplyEnd.DONE) > 0, "who is still heard");

        // The headphones' microphone hears the wearer 20 dB lower than the phone's did: still the wearer.
        float[] quieter = new float[24000];
        java.util.Arrays.fill(quieter, ROOM);
        ReplyEnd moved = new ReplyEnd(window -> Math.abs(window[0]) > HUSH, thinking.loudest());
        check(moved.hear(quieter, quieter.length, ReplyEnd.HEADPHONES) == ReplyEnd.NOTHING && moved.spoken() && moved.talking(), "judged against its own microphone");
        check(moved.loudest()[ReplyEnd.PHONE] == thinking.loudest()[ReplyEnd.PHONE] && moved.loudest()[ReplyEnd.HEADPHONES] > 0, "and each is remembered");

        // What came before the wearer is left out, but for a second in case their first word was missed.
        ReplyEnd after = new ReplyEnd(window -> Math.abs(window[0]) > HUSH, thinking.loudest());
        hear(after, ROOM, 5000, ReplyEnd.NOTHING);
        check(after.own(new float[80000]).length == 80000, "all of it while nobody is known to have spoken");
        hear(after, WEARER, 2000, ReplyEnd.NOTHING);
        int own = after.own(new float[112000]).length;
        check(own >= 47000 && own <= 49000, "kept " + own + " samples of a 2 s reply");
        check(after.own(new float[1600]).length == 1600, "never more than there is");

        // The family carries on after the wearer stops, 20 dB below.
        ReplyEnd table = open();
        hear(table, WEARER, 1500, ReplyEnd.NOTHING);
        int over = hear(table, ROOM, 5000, ReplyEnd.DONE);
        check(over >= 600 && over <= 1000, "ended over other people's talk after " + over + " ms");

        // Someone as loud as the wearer cannot be told apart, so the reply stays open.
        ReplyEnd loud = open();
        hear(loud, WEARER, 1000, ReplyEnd.NOTHING);
        hear(loud, WEARER / 2, 20000, ReplyEnd.NOTHING);

        // Nothing said, by a hush or by digital silence, which Silero takes for speech: given up at 8 s, once.
        for (float nothing : new float[] { HUSH, 0 }) {
            int gone = hear(open(), nothing, 20000, ReplyEnd.SILENT);
            check(gone >= 8000 && gone <= 8300, "gave up after " + gone + " ms");
        }

        // The detector is deaf to this voice: the recogniser is asked each second, and a sentence keeps the reply open.
        ReplyEnd deaf = open();
        int asked = 0;
        for (int tenth = 0; tenth < 120; tenth++) {
            float[] chunk = new float[1600];
            java.util.Arrays.fill(chunk, HUSH);
            int decided = deaf.hear(chunk, chunk.length, ReplyEnd.PHONE);
            check(decided != ReplyEnd.SILENT, "not given up on while words are coming");
            if (decided == ReplyEnd.UNSURE) { asked++; deaf.answered(true); }
        }
        check(asked >= 11 && asked <= 12, "asked " + asked + " times in 12 s");
        deaf.accept();
        check(deaf.paused() && deaf.over(), "ended on its words");
        hear(deaf, HUSH, 10000, ReplyEnd.NOTHING);

        // A noise the detector took for speech: no words in it, so the wearer still has their turn.
        ReplyEnd noise = open();
        hear(noise, WEARER, 400, ReplyEnd.NOTHING);
        check(hear(noise, HUSH, 400, ReplyEnd.PAUSED) > 0, "looked like a pause");
        noise.nothing();
        hear(noise, HUSH, 2000, ReplyEnd.NOTHING);
        hear(noise, WEARER / 4, 1000, ReplyEnd.NOTHING);
        check(hear(noise, HUSH, 1000, ReplyEnd.DONE) > 0, "then ends after real speech, however loud the noise was");

        // A cough is not a reply, and a first word at the last moment is not given up on.
        ReplyEnd late = open();
        hear(late, WEARER, 100, ReplyEnd.NOTHING);
        hear(late, HUSH, 7700, ReplyEnd.NOTHING);
        hear(late, WEARER, 1000, ReplyEnd.NOTHING);
        check(hear(late, HUSH, 1000, ReplyEnd.DONE) > 0, "heard to its end");
    }
}
