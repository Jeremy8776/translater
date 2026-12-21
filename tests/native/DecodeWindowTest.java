package com.translater.recognition;

import java.util.Arrays;

/** A cut lands in the quietest moment, and only a silent decode of a long piece is tried again. */
public final class DecodeWindowTest {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    public static void main(String[] args) {
        float[] talk = new float[DecodeWindow.LOOK_BACK];
        for (int index = 0; index < talk.length; index++) talk[index] = index % 2 == 0 ? 0.3f : -0.3f;
        Arrays.fill(talk, 8000, 9600, 0.01f);
        int cut = DecodeWindow.quietest(talk);
        check(cut >= 8400 && cut <= 9200, "the cut is inside the gap between words: " + cut);

        Arrays.fill(talk, 8000, 9600, 0.3f);
        Arrays.fill(talk, talk.length - DecodeWindow.QUIET, talk.length, 0f);
        cut = DecodeWindow.quietest(talk);
        check(cut > talk.length - DecodeWindow.QUIET && cut <= talk.length, "a gap at the very end is found: " + cut);
        check(DecodeWindow.quietest(new float[100]) == 100, "too little audio cuts at its end");
        check(DecodeWindow.quietest(new float[0]) == 0, "no audio is not an error");

        check(DecodeWindow.retry("<sil>", 32000), "a long piece heard as silence is tried again");
        check(DecodeWindow.retry(" <sil> <sil>", 32000), "repeated silence tokens are still silence");
        check(DecodeWindow.retry(null, 32000), "no text is silence");
        check(!DecodeWindow.retry("<sil>", 16000), "a short piece may really be silent");
        check(!DecodeWindow.retry("好<sil>", 32000), "any word means it was heard");

        float[] padded = DecodeWindow.padded(new float[] { 0.5f, 0.25f });
        check(padded.length == DecodeWindow.RETRY_PAD + 2, "padding adds its own length");
        check(padded[0] == 0f && padded[DecodeWindow.RETRY_PAD] == 0.5f && padded[padded.length - 1] == 0.25f, "speech follows the silence unchanged");
    }
}
