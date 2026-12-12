package com.translater.recognition;

/** Off-pair language picks survive only when the captions heard Chinese in the same window. */
public final class LanguageGuardTest {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    public static void main(String[] args) {
        check(LanguageGuard.keep("<|en|>", "", Long.MIN_VALUE, 1000), "English is always kept");
        check(LanguageGuard.keep("<|zh|>", "", Long.MIN_VALUE, 1000), "Chinese is always kept");
        check(LanguageGuard.keep("", "", Long.MIN_VALUE, 1000), "an unknown tag is kept");
        check(!LanguageGuard.keep("<|yue|>", "en,zh", Long.MIN_VALUE, 1000), "Cantonese with no Chinese caption is dropped (Hello heard as 系女)");
        check(!LanguageGuard.keep("<|ja|>", "en,zh", 900, 1000), "a Chinese caption from before the window does not count");
        check(LanguageGuard.keep("<|yue|>", "en,zh", 1500, 1000), "Cantonese is kept while the captions hear Chinese");
        check(LanguageGuard.keep("<|ja|>", "en,ja", Long.MIN_VALUE, 1000), "Japanese is kept in an English and Japanese conversation");
        check(LanguageGuard.keep("<|ko|>", "ko", Long.MIN_VALUE, 1000), "Korean is kept when listening for Korean");
        check(!LanguageGuard.keep("<|ko|>", "en,ja", Long.MIN_VALUE, 1000), "Korean is still dropped in an English and Japanese conversation");
        check(!LanguageGuard.keep("<|ja|>", null, Long.MIN_VALUE, 1000), "no stated languages keeps the old rule");
        check(LanguageGuard.hasHan("你好没关系"), "Han characters are detected");
        check(!LanguageGuard.hasHan("HELLO"), "Latin captions are not Chinese");
        check(!LanguageGuard.hasHan(null), "no caption is not Chinese");
    }
}
