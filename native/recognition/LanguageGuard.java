package com.translater.recognition;

/**
 * Keeps SenseVoice inside the conversation's languages. It picks a language per decode, and on short
 * English it sometimes picks Cantonese or Japanese: "Hello" became 系女 in a real S24 session.
 * sherpa-onnx (checked on 1.13.7) reads SenseVoice's language from a config it cannot change at runtime,
 * so an off-pair pick cannot be re-decoded. English, Chinese and the conversation's own languages are
 * always kept. Anything else is kept only when the streaming captions, which hear the same audio, showed
 * Chinese characters during the window; otherwise it is dropped.
 * The conversation's languages were not consulted until 12 December 2026, so Japanese and Korean lost
 * most of their lines: 1 of 3 Japanese and 2 of 3 Korean sentences were dropped in Listen on the S24.
 * Pure Java so it runs on the host.
 */
final class LanguageGuard {
    private LanguageGuard() { }

    /**
     * lang is SenseVoice's tag such as "<|en|>"; expected is the conversation's languages as recogniser codes
     * joined by commas, such as "en,ja"; lastHanCaptionMs and windowStartMs share the wall clock.
     */
    static boolean keep(String lang, String expected, long lastHanCaptionMs, long windowStartMs) {
        String code = lang == null ? "" : lang.replaceAll("[^a-z]", "");
        if (code.isEmpty() || code.equals("en") || code.equals("zh")) return true;
        if (expected != null) for (String wanted : expected.split(",")) if (code.equals(wanted.trim())) return true;
        return lastHanCaptionMs >= windowStartMs;
    }

    static boolean hasHan(String text) {
        if (text == null) return false;
        for (int index = 0; index < text.length(); index++) {
            char character = text.charAt(index);
            if (character >= '一' && character <= '鿿') return true;
        }
        return false;
    }
}
