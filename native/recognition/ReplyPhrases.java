package com.translater.recognition;

import java.util.List;

/**
 * Finds the phrases that can leave an open microphone while the wearer is still talking.
 *
 * Each call is one decode of the line so far. A phrase leaves at a mark when more words have followed it and the three
 * words before it were heard at the same moment in the decode before. Only those three are compared: the first words of
 * a line can change with every decode for as long as it lasts, so RollingCommit's agreement from the start of the line
 * would never let it go. For the same reason the audio itself is cut, at the quietest moment between the two words,
 * and what is left is decoded afresh; nothing already sent has to be found again.
 *
 * Measured with scripts/reply-phrase-bench.py (22/12/2026): cut like this, speech without a pause had 15.8% word errors
 * against 15.8% decoded whole, and its first phrase left 5.8 s before the pause that used to send it. A comma needs
 * COMMA words before it, or half sentences leave on their own. A line with no mark for LONG is cut between two words.
 *
 * Real speech has fewer marks than that: his longest line on the S24 had none in its last 5 s. So a line may also leave before a
 * word that joins two clauses, with COMMA words before it and JOINED after. 12.7% changed words against 12.0% without it
 * on his replies run together, no more errors on the synthetic lines.
 * shortcut: the joining words are English only; other languages wait for a mark, add theirs when someone replies in one.
 *
 * Invariants: a phrase never holds the last word heard; at is inside the audio given. One thread. Pure Java so it runs
 * on the host.
 */
final class ReplyPhrases {
    /** Speech between two decodes. */
    static final int STEP = ReplyHold.RATE * 7 / 10;
    /** The least audio worth decoding. */
    static final int LEAST = ReplyHold.RATE;
    static final int COMMA = 6;
    private static final int STOP = 2;
    private static final java.util.Set<String> JOINS = new java.util.HashSet<>(java.util.Arrays.asList("and", "but", "because"));
    /** The joining word and two more, so that "salt and pepper" at the end of a line stays whole. */
    private static final int JOINED = 3;
    private static final int SAME = 3;
    private static final float MOVED = 0.25f;
    static final float LONG = 9f;
    private static final String STOPS = ".?!。？！";
    private static final String COMMAS = ",;，；、";

    static final class Phrase {
        final String text;
        /** Where it ends, in samples from the start of the audio decoded. */
        final int at;
        Phrase(String text, int at) { this.text = text; this.at = at; }
    }

    private List<RollingCommit.Word> before;

    /** What comes next is not the line heard so far. */
    void restart() { before = null; }

    /** The phrase that is finished in this decode, or null. Taking one starts afresh. */
    Phrase next(String[] tokens, float[] stamps, float[] samples) {
        List<RollingCommit.Word> now = stamps.length < tokens.length ? null : RollingCommit.words(tokens, stamps);
        List<RollingCommit.Word> last = before;
        before = now;
        if (now == null || last == null) return null;
        int count = marked(last, now);
        if (count == 0) count = joined(last, now);
        if (count == 0 && samples.length >= LONG * ReplyHold.RATE) count = widest(last, now);
        if (count == 0) return null;
        StringBuilder text = new StringBuilder();
        for (int index = 0; index < count; index++) text.append(now.get(index).text);
        int from = Math.min(samples.length, sample(now.get(count - 1)));
        int to = Math.max(from, Math.min(samples.length, sample(now.get(count))));
        before = null;
        return new Phrase(text.toString().trim(), from + Math.min(to - from, DecodeWindow.quietest(java.util.Arrays.copyOfRange(samples, from, to))));
    }

    private static int marked(List<RollingCommit.Word> last, List<RollingCommit.Word> now) {
        for (int count = now.size() - 1; count >= STOP; count--) {
            String text = now.get(count - 1).text.trim();
            char mark = text.isEmpty() ? ' ' : text.charAt(text.length() - 1);
            boolean ends = STOPS.indexOf(mark) >= 0 || (COMMAS.indexOf(mark) >= 0 && count >= COMMA);
            if (ends && settled(last, now, count)) return count;
        }
        return 0;
    }

    /** With no mark to go by: before the last word that joins a clause to this one. */
    private static int joined(List<RollingCommit.Word> last, List<RollingCommit.Word> now) {
        for (int count = now.size() - JOINED; count >= COMMA; count--)
            if (JOINS.contains(now.get(count).key) && settled(last, now, count)) return count;
        return 0;
    }

    /** Still nothing: before the longest wait for a word, leaving COMMA words on this side of it. */
    private static int widest(List<RollingCommit.Word> last, List<RollingCommit.Word> now) {
        int best = 0;
        float longest = 0;
        for (int count = COMMA; count < now.size(); count++) {
            float wait = now.get(count).start - now.get(count - 1).start;
            if (wait > longest && settled(last, now, count)) { longest = wait; best = count; }
        }
        return best;
    }

    /** Whether the words just before this point were there, at the same moment, in the decode before. */
    private static boolean settled(List<RollingCommit.Word> last, List<RollingCommit.Word> now, int count) {
        int size = Math.min(SAME, count);
        for (int end = size; end <= last.size(); end++) {
            if (Math.abs(last.get(end - 1).start - now.get(count - 1).start) > MOVED) continue;
            int same = 0;
            while (same < size && last.get(end - 1 - same).key.equals(now.get(count - 1 - same).key)) same++;
            if (same == size) return true;
        }
        return false;
    }

    private static int sample(RollingCommit.Word word) { return Math.max(0, Math.round(word.start * ReplyHold.RATE)); }
}
