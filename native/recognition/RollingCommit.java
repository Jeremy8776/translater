package com.translater.recognition;

import java.util.ArrayList;
import java.util.List;

/**
 * The commit policy of rolling recognition, free of audio and model types so it runs on the host.
 *
 * Each update receives one decode of the utterance window so far. Words that the previous decode
 * agrees with as a prefix are committed (LocalAgreement-2, Machacek et al. 2023). Committed words are
 * released at clause marks, so translation receives clauses, never fragments; a clause with no mark
 * is released after LONG_CLAUSE_MS. A finish update commits and releases everything.
 *
 * What is already committed is tracked as text, not a word count: consecutive decodes can split the
 * same speech into different tokens ("爬山" then "爬", "山"), and a count released "山。" twice on the
 * S24. After a committed sentence end, advanceMs() tells the caller where the next window may start;
 * the committed text beyond it carries into the shorter window. Each clause carries the wall-clock
 * span of its words, which the session uses to judge echo by when the audio was heard.
 */
final class RollingCommit {
    static final class Clause {
        final String text;
        final long fromMs;
        final long toMs;

        Clause(String text, long fromMs, long toMs) { this.text = text; this.fromMs = fromMs; this.toMs = toMs; }
    }

    static final long LONG_CLAUSE_MS = 5000;
    private static final String CLAUSE_MARKS = "，。？！；,.?!;";
    private static final String SENTENCE_MARKS = "。？！.?!";

    private static final class Word {
        String key;
        String text;
        final float start;

        Word(String key, String text, float start) { this.key = key; this.text = text; this.start = start; }
    }

    private static final class Pending {
        final String text;
        final long ms;

        Pending(String text, long ms) { this.text = text; this.ms = ms; }
    }

    private List<String> previous;
    /** Normalised text of this window's words already committed. */
    private String committedKeys = "";
    private final List<Pending> pending = new ArrayList<>();
    private long advanceMs;

    /** After the last update: where the next window may begin, in ms from this window's start; 0 to keep it. */
    long advanceMs() { return advanceMs; }

    List<Clause> update(String[] tokens, float[] stamps, long windowStartMs, long windowEndMs, boolean finish) {
        advanceMs = 0;
        // Qwen3-ASR returns no timestamps. Spread tokens evenly for clause spans, and never move the window:
        // a cut from guessed times lands mid-word, and the next window repeated it on the desktop bench.
        boolean timed = stamps.length > 0 || tokens.length == 0;
        if (!timed) {
            stamps = new float[tokens.length];
            float seconds = (windowEndMs - windowStartMs) / 1000f;
            for (int index = 0; index < tokens.length; index++) stamps[index] = seconds * index / tokens.length;
        }
        List<Word> words = words(tokens, stamps);
        int start = committedLength(words);
        int agreed = finish ? words.size() : agreement(words);
        if (!finish) previous = keys(words);
        StringBuilder committed = new StringBuilder(committedKeys);
        for (int index = start; index < agreed; index++) {
            pending.add(new Pending(words.get(index).text, windowStartMs + Math.round(words.get(index).start * 1000)));
            committed.append(words.get(index).key);
        }
        committedKeys = committed.toString();
        int committedEnd = Math.max(start, agreed);
        long reachedMs = committedEnd < words.size() ? windowStartMs + Math.round(words.get(committedEnd).start * 1000) : windowEndMs;
        List<Clause> released = new ArrayList<>();
        release(released, reachedMs, finish);
        if (!finish) {
            int lastEnd = -1;
            for (int index = 0; index < committedEnd; index++) if (endsWithAny(words.get(index).text, SENTENCE_MARKS)) lastEnd = index;
            if (timed && lastEnd >= 0 && lastEnd + 1 < words.size()) {
                advanceMs = Math.round(words.get(lastEnd + 1).start * 1000);
                previous = null;
                committedKeys = String.join("", keys(words.subList(lastEnd + 1, committedEnd)));
            }
        }
        return released;
    }

    /** How far the end of committed text may move when a later decode revises earlier words. */
    private static final int TAIL_SLACK = 6;

    /**
     * Where this decode's already-committed text ends. Found by the last few committed characters near
     * their expected position, not by length alone: a decode that inserted "了" before committed words
     * shifted everything by one, and a length-based skip released "山。" a second time on the S24.
     */
    private int committedLength(List<Word> words) {
        if (committedKeys.isEmpty()) return 0;
        StringBuilder joined = new StringBuilder();
        int[] ends = new int[words.size()];
        for (int index = 0; index < words.size(); index++) { joined.append(words.get(index).key); ends[index] = joined.length(); }
        int expected = committedKeys.length();
        int matchEnd = -1;
        for (int size = Math.min(4, expected); size >= 1 && matchEnd < 0; size--) {
            String tail = committedKeys.substring(expected - size);
            for (int from = joined.indexOf(tail); from >= 0; from = joined.indexOf(tail, from + 1)) {
                int end = from + size;
                if (Math.abs(end - expected) <= TAIL_SLACK && (matchEnd < 0 || Math.abs(end - expected) < Math.abs(matchEnd - expected))) matchEnd = end;
            }
        }
        if (matchEnd < 0) matchEnd = expected;
        for (int index = 0; index < words.size(); index++) if (ends[index] >= matchEnd) return index + 1;
        return words.size();
    }

    private int agreement(List<Word> words) {
        if (previous == null) return 0;
        int agreed = 0;
        while (agreed < words.size() && agreed < previous.size() && previous.get(agreed).equals(words.get(agreed).key)) agreed++;
        return agreed;
    }

    /** Release pending words up to the last clause mark, all of them, or a clause that has run too long. */
    private void release(List<Clause> out, long reachedMs, boolean all) {
        if (pending.isEmpty()) return;
        int cut = -1;
        for (int index = 0; index < pending.size(); index++) if (endsWithAny(pending.get(index).text, CLAUSE_MARKS)) cut = index;
        if (all || (cut < 0 && reachedMs - pending.get(0).ms >= LONG_CLAUSE_MS)) cut = pending.size() - 1;
        if (cut < 0) return;
        StringBuilder text = new StringBuilder();
        for (int index = 0; index <= cut; index++) text.append(pending.get(index).text);
        long toMs = cut + 1 < pending.size() ? pending.get(cut + 1).ms : reachedMs;
        String clause = text.toString().trim();
        if (!clause.isEmpty()) out.add(new Clause(clause, pending.get(0).ms, toMs));
        pending.subList(0, cut + 1).clear();
    }

    /** One entry per word; punctuation joins the word before it, and SenseVoice's English word pieces are rejoined. */
    static List<Word> words(String[] tokens, float[] stamps) {
        List<Word> out = new ArrayList<>();
        for (int index = 0; index < tokens.length; index++) {
            String token = tokens[index];
            String key = normalise(token);
            Word last = out.isEmpty() ? null : out.get(out.size() - 1);
            if (key.isEmpty()) {
                if (last != null) last.text += token;
            } else if (last != null && !token.startsWith(" ") && latin(token.charAt(0)) && latin(last.text.charAt(last.text.length() - 1))) {
                last.key += key;
                last.text += token;
            } else {
                float start = index < stamps.length ? stamps[index] : last == null ? 0 : last.start;
                out.add(new Word(key, token, start));
            }
        }
        return out;
    }

    private static List<String> keys(List<Word> words) {
        List<String> keys = new ArrayList<>(words.size());
        for (Word word : words) keys.add(word.key);
        return keys;
    }

    private static String normalise(String token) {
        StringBuilder key = new StringBuilder();
        for (int offset = 0; offset < token.length(); ) {
            int point = token.codePointAt(offset);
            if (Character.isLetterOrDigit(point)) key.appendCodePoint(Character.toLowerCase(point));
            offset += Character.charCount(point);
        }
        return key.toString();
    }

    private static boolean latin(char character) {
        return (character >= 'a' && character <= 'z') || (character >= 'A' && character <= 'Z') || character == '\'';
    }

    private static boolean endsWithAny(String text, String marks) {
        String trimmed = text.trim();
        return !trimmed.isEmpty() && marks.indexOf(trimmed.charAt(trimmed.length() - 1)) >= 0;
    }
}
