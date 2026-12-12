package com.translater.speech;

import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;

/** Host test: every word is pronounced or the whole text is refused, because the engine drops what it cannot find. */
public final class EnglishPhonemesTest {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    private static String text(int[] points) { return new String(points, 0, points.length); }

    public static void main(String[] args) {
        Map<String, String> lexicon = EnglishPhonemes.parse(Arrays.asList(
            "come k ˈ ʌ m", "Come K A P S", "on ˈ ɑ n", "sit s ˈ ɪ t", "down d ˈ W n", "that ð ˈ æ t", "get ɡ ˈ ɛ t",
            "tea t ˈ i", "box b ˈ ɑ k s", "try t ɹ ˈ I", "bake b ˈ A k", "stop s t ˈ ɑ p", "want w ˈ ɑ n t", "call k ˈ ɔ l",
            "make m ˈ A k", "run ɹ ˈ ʌ n", "slow s l ˈ O", "we w i", "should ʃ ˈ ʊ d", "three θ ɹ ˈ i", "at æ t",
            "twenty t w ˈ ɛ n t i", "one w ˈ ʌ n", "hundred h ˈ ʌ n d ɹ ə d", "and æ n d", "five f ˈ I v", "", "broken"));
        Map<String, String> names = new HashMap<>();
        names.put("daniel", "dˈænjəl");
        EnglishPhonemes english = new EnglishPhonemes(lexicon, names);

        int[][] clauses = english.phonemise("Come on, sit down.");
        check(clauses != null && clauses.length == 2, "one sequence per clause");
        check(text(clauses[0]).equals("kˈʌm ˈɑn,"), "words joined by a space, the comma last, the first pronunciation kept: " + text(clauses[0]));
        check(text(clauses[1]).equals("sˈɪt dˈWn."), "second clause: " + text(clauses[1]));

        check("ðˈæts".equals(english.word("that's")), "'s after a voiceless sound is s");
        check("tˈiz".equals(english.word("tea's")), "'s after a vowel is z");
        check("ɡˈɛts".equals(english.word("gets")), "third person s");
        check("bˈɑksᵻz".equals(english.word("boxes")), "es after a hiss");
        check("tɹˈIz".equals(english.word("tries")), "ies from y");
        check("tɹˈId".equals(english.word("tried")), "ied from y");
        check("bˈAkt".equals(english.word("baked")), "ed after a dropped e, voiceless");
        check("stˈɑpt".equals(english.word("stopped")), "ed after a doubled consonant");
        check("wˈɑntᵻd".equals(english.word("wanted")), "ed after t");
        check("kˈɔld".equals(english.word("called")), "ed after a voiced sound");
        check("mˈAkɪŋ".equals(english.word("making")), "ing after a dropped e");
        check("ɹˈʌnɪŋ".equals(english.word("running")), "ing after a doubled consonant");
        check("slˈOli".equals(english.word("slowly")), "ly");
        check("ðˈætᵊl".equals(english.word("that'll")) && "ʃˈʊdəv".equals(english.word("should've")), "'ll and 've");
        check("dˈænjəl".equals(english.word("Daniel")), "a name from the manifest, whatever its case");
        check("kˈʌm".equals(english.word("'come'")), "quoting apostrophes are not part of the word");

        check(english.phonemise("Come on, Xiaoyu.") == null, "an unknown name refuses the whole text");
        check(english.phonemise("Come on & sit") == null, "an unread symbol refuses the whole text");
        check(english.phonemise("We sit at 3.5") == null && english.phonemise("at 3:30") == null && english.phonemise("the 15th") == null,
            "decimals, times and ordinals are refused, not misread");
        check(english.phonemise("") == null && english.phonemise(" ... ") == null && english.phonemise(null) == null, "nothing to say");

        check(text(english.phonemise("We sit at 3")[0]).equals("wi sˈɪt æt θɹˈi"), "a whole number is spoken as words");
        check(EnglishPhonemes.words(125).equals("one hundred and twenty five"), "hundreds");
        check(EnglishPhonemes.words(21003).equals("twenty one thousand and three"), "thousands");
        check(EnglishPhonemes.words(0).equals("zero") && EnglishPhonemes.words(40).equals("forty"), "zero and round tens");
        check(text(english.phonemise("Sit down - sit “down”!?")[0]).equals("sˈɪt dˈWn sˈɪt dˈWn!"), "dashes and quotes are spacing, marks close a clause once");
        System.out.println("EnglishPhonemesTest passed");
    }
}
