package com.translater.speech;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * English text to the phoneme sequences a neural voice is given, so nothing is ever silently left out.
 *
 * sherpa-onnx 2.x has no espeak-ng: it reads English from a pronunciation lexicon and skips every word the
 * lexicon lacks without failing ("that's", "gets", any name). A spoken translation with a word missing is
 * worse than a robotic one, so the app does the lookup itself: lexicon first, then the regular endings the
 * lexicon leaves out (plural and possessive s, past ed, ing, ly, 'll, 've, 'd), then whole numbers. If any
 * word still has no pronunciation the answer is null and the caller speaks with the phone's own voice.
 *
 * Symbols are the lexicon's own (Kokoro's lexicon-us-en.txt, which the bilingual Matcha model was trained
 * on). The output mirrors what sherpa builds from text: one sequence per clause, words separated by a
 * space, the clause's punctuation mark last.
 *
 * Pure Java so it runs on the host. shortcut: decimals, times, ordinals ("3.5", "3:30", "15th") and symbols
 * such as % are refused rather than read; add them here when the fallback voice is heard too often.
 */
final class EnglishPhonemes {
    private static final String[] ONES = { "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
        "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen" };
    private static final String[] TENS = { "", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety" };

    private final Map<String, String> lexicon;

    /** lexicon maps a lower-case word to its phonemes with no spaces; names holds extra words in the same form. */
    EnglishPhonemes(Map<String, String> lexicon, Map<String, String> names) {
        this.lexicon = lexicon;
        if (names != null) this.lexicon.putAll(names);
    }

    /** Lexicon lines are "word p h o n e s". The first pronunciation of a word wins, as it does in sherpa. */
    static Map<String, String> parse(Iterable<String> lines) {
        Map<String, String> words = new HashMap<>(262144);
        for (String line : lines) {
            int space = line.indexOf(' ');
            if (space <= 0) continue;
            String phones = line.substring(space + 1).replace(" ", "");
            if (!phones.isEmpty()) words.putIfAbsent(line.substring(0, space).toLowerCase(java.util.Locale.ROOT), phones);
        }
        return words;
    }

    /** One code point sequence per clause, or null when any part of the text has no known pronunciation. */
    int[][] phonemise(String text) {
        if (text == null) return null;
        String plain = text.replace('’', '\'').replace('‘', '\'').replace("…", ".")
            .replaceAll("[\"“”()\\[\\]]", " ").replaceAll("[\u2014\u2013-]", " ");
        // A digit beside a point, colon or letter is a decimal, a time or an ordinal, none of which are read here.
        if (plain.matches("(?s).*(\\d[.:,]\\d|\\d[A-Za-z]|[A-Za-z]\\d).*")) return null;
        List<int[]> clauses = new ArrayList<>();
        StringBuilder clause = new StringBuilder();
        int index = 0;
        while (index < plain.length()) {
            char character = plain.charAt(index);
            if (Character.isWhitespace(character)) { index++; continue; }
            if (",.!?;:".indexOf(character) >= 0) {
                // A run of marks ("?!", "...") closes the clause once.
                if (clause.length() > 0) { clauses.add(clause.append(character).codePoints().toArray()); clause.setLength(0); }
                index++;
                continue;
            }
            int end = index;
            String spoken;
            if (character >= '0' && character <= '9') {
                while (end < plain.length() && plain.charAt(end) >= '0' && plain.charAt(end) <= '9') end++;
                spoken = number(plain.substring(index, end));
            } else if (isLetter(character) || character == '\'') {
                while (end < plain.length() && (isLetter(plain.charAt(end)) || plain.charAt(end) == '\'')) end++;
                spoken = word(plain.substring(index, end));
            } else return null;
            if (spoken == null) return null;
            if (!spoken.isEmpty()) {
                if (clause.length() > 0) clause.append(' ');
                clause.append(spoken);
            }
            index = end;
        }
        if (clause.length() > 0) clauses.add(clause.codePoints().toArray());
        return clauses.isEmpty() ? null : clauses.toArray(new int[0][]);
    }

    private static boolean isLetter(char character) {
        return (character >= 'a' && character <= 'z') || (character >= 'A' && character <= 'Z');
    }

    /** Phonemes for one written word, "" for a stray apostrophe, or null when it cannot be pronounced. */
    String word(String written) {
        String word = written.toLowerCase(java.util.Locale.ROOT).replaceAll("^'+|'+$", "");
        if (word.isEmpty()) return "";
        String known = lexicon.get(word);
        if (known != null) return known;
        if (word.endsWith("'s")) return plural(lexicon.get(cut(word, 2)));
        if (word.endsWith("'ll")) return join(lexicon.get(cut(word, 3)), "ᵊl");
        if (word.endsWith("'ve")) return join(lexicon.get(cut(word, 3)), "əv");
        if (word.endsWith("'d")) return past(lexicon.get(cut(word, 2)));
        if (word.indexOf('\'') >= 0) return null;
        String found = null;
        if (word.endsWith("ies")) found = plural(lexicon.get(cut(word, 3) + "y"));
        if (found == null && word.endsWith("es") && cut(word, 2).matches(".*(s|x|z|ch|sh)")) found = plural(lexicon.get(cut(word, 2)));
        if (found == null && word.endsWith("s") && !word.endsWith("ss")) found = plural(lexicon.get(cut(word, 1)));
        if (found == null && word.endsWith("ied")) found = past(lexicon.get(cut(word, 3) + "y"));
        if (found == null && word.endsWith("ed")) found = past(stem(cut(word, 2), cut(word, 1)));
        if (found == null && word.endsWith("ing")) found = join(stem(cut(word, 3), cut(word, 3) + "e"), "ɪŋ");
        if (found == null && word.endsWith("ly")) found = join(lexicon.get(cut(word, 2)), "li");
        return found;
    }

    private static String cut(String word, int letters) { return word.substring(0, Math.max(0, word.length() - letters)); }

    /** The stem as written, with its dropped e restored ("baked"), or with a doubled consonant undone ("stopped"). */
    private String stem(String plain, String restored) {
        String found = lexicon.get(plain);
        if (found == null) found = lexicon.get(restored);
        int length = plain.length();
        if (found == null && length > 2 && plain.charAt(length - 1) == plain.charAt(length - 2)) found = lexicon.get(cut(plain, 1));
        return found;
    }

    private static String join(String stem, String ending) { return stem == null ? null : stem + ending; }

    /** The last sound of a word, past any stress or length mark. */
    private static char last(String phones) {
        for (int index = phones.length() - 1; index >= 0; index--) {
            char phone = phones.charAt(index);
            if (phone != 'ˈ' && phone != 'ˌ' && phone != 'ː') return phone;
        }
        return ' ';
    }

    /** Plural, possessive and third person s: "iz" after a hiss, "s" after a voiceless sound, otherwise "z". */
    private static String plural(String stem) {
        if (stem == null) return null;
        char sound = last(stem);
        if ("szʃʒʧʤ".indexOf(sound) >= 0) return stem + "ᵻz";
        return stem + ("ptkfθ".indexOf(sound) >= 0 ? "s" : "z");
    }

    /** Past ed: "id" after t or d, "t" after a voiceless sound, otherwise "d". */
    private static String past(String stem) {
        if (stem == null) return null;
        char sound = last(stem);
        if (sound == 't' || sound == 'd') return stem + "ᵻd";
        return stem + ("pkfθsʃʧ".indexOf(sound) >= 0 ? "t" : "d");
    }

    /** A whole number below a million as spoken words, each looked up like any other word. */
    private String number(String digits) {
        if (digits.length() > 6) return null;
        StringBuilder spoken = new StringBuilder();
        for (String word : words(Integer.parseInt(digits)).split(" ")) {
            String phones = lexicon.get(word);
            if (phones == null) return null;
            if (spoken.length() > 0) spoken.append(' ');
            spoken.append(phones);
        }
        return spoken.toString();
    }

    static String words(int value) {
        if (value < 20) return ONES[value];
        if (value < 100) return TENS[value / 10] + (value % 10 == 0 ? "" : " " + ONES[value % 10]);
        if (value < 1000) return ONES[value / 100] + " hundred" + (value % 100 == 0 ? "" : " and " + words(value % 100));
        return words(value / 1000) + " thousand" + (value % 1000 == 0 ? "" : (value % 1000 < 100 ? " and " : " ") + words(value % 1000));
    }
}
