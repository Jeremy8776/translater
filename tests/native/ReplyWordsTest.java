package com.translater.recognition;

/** Real words are counted, the recogniser's inventions for silence are not. */
public final class ReplyWordsTest {
    private static void count(int wanted, String text) {
        int found = ReplyWords.count(text);
        if (found != wanted) throw new AssertionError("\"" + text + "\" counted as " + found + ", not " + wanted);
    }

    public static void main(String[] args) {
        for (String silence : new String[] { "", ".", "I.", "II.", "The.", "In.", " " }) count(0, silence);
        count(1, "Okay.");
        count(1, "No.");
        count(5, "Can you hear me? I");
        count(3, "I don't know.");
        count(4, "\u4f60\u597d\u5417\uff1f\u597d");
        if (!ReplyWords.plain("Can you, hear me?").equals(ReplyWords.plain("can you hear me."))) throw new AssertionError("punctuation is not a change of words");
    }
}
