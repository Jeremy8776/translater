package com.translater.speech;

import java.util.Locale;

/** Adversarial voice inventories: online defaults and incomplete installs cannot count as ready. */
public final class OfflineVoicePolicyTest {
    private static void expect(boolean accepted, String requested, String candidate, boolean network, boolean missing) {
        boolean actual = OfflineVoicePolicy.accepts(Locale.forLanguageTag(requested), Locale.forLanguageTag(candidate), network, missing);
        if (actual != accepted) throw new AssertionError(requested + " / " + candidate + " accepted=" + actual);
    }

    public static void main(String[] args) {
        expect(true, "en-US", "en-GB", false, false);
        expect(false, "en-US", "en-US", true, false);
        expect(false, "zh-CN", "zh-CN", false, true);
        expect(false, "en-US", "zh-CN", false, false);
        expect(false, "zh-CN", "zh-HK", false, false);
        expect(false, "zh-CN", "yue-HK", false, false);
        expect(true, "zh-CN", "zh-TW", false, false);
        expect(true, "zh-CN", "zh-SG", false, false);
        expect(true, "zh-CN", "zh", false, false);
        expect(true, "zh-CN", "zh-CN", false, false);
        expect(false, "und", "und", false, false);
    }
}
