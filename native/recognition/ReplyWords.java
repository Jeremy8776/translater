package com.translater.recognition;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Tells words the wearer said from the ones SenseVoice writes for silence.
 *
 * In 121 empty 8 s stretches from the S24 it wrote "I." 105 times, "." 6, "The." 5, and "II." and "In." now and then;
 * two or more words came twice (scripts/reply-words-bench.py, 22/12/2026). So one of those alone is nothing, and a
 * sentence is two words or more. Chinese, Japanese and Korean are counted by the character. Pure Java so it runs on
 * the host.
 */
final class ReplyWords {
    private static final Set<String> INVENTED = new HashSet<>(Arrays.asList("i", "ii", "the", "in", "a"));

    private ReplyWords() { }

    /** The words alone, lower case and without punctuation, so two decodes of the same speech compare equal. */
    static String plain(String text) {
        StringBuilder out = new StringBuilder();
        for (int index = 0; index < text.length(); ) {
            int letter = text.codePointAt(index);
            index += Character.charCount(letter);
            boolean single = Character.isIdeographic(letter) || Character.UnicodeScript.of(letter) == Character.UnicodeScript.HIRAGANA
                || Character.UnicodeScript.of(letter) == Character.UnicodeScript.KATAKANA || Character.UnicodeScript.of(letter) == Character.UnicodeScript.HANGUL;
            if (single) out.append(' ').appendCodePoint(letter).append(' ');
            else if (Character.isLetterOrDigit(letter)) out.appendCodePoint(letter);
            else if (letter != '\'') out.append(' ');
        }
        return out.toString().trim().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
    }

    /** How many words were said; 0 for none, or for one that silence is known to produce. */
    static int count(String text) {
        String plain = plain(text);
        if (plain.isEmpty() || INVENTED.contains(plain)) return 0;
        return plain.split(" ").length;
    }
}
