package com.translater.translate;

/** Chinese to English rewrites dialect and labels context as reference only; other pairs are refused. */
public final class TranslationPromptTest {
    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    private static void plain(String heard, String expected) {
        String actual = TranslationPrompt.plain(heard);
        check(actual.equals(expected), heard + " rewrote to " + actual + ", expected " + expected);
    }

    public static void main(String[] args) {
        plain("恁都饿了吧？", "你们都饿了吧？");
        plain("多吃点，得劲不得劲？", "多吃点，好吃不好吃？");
        plain("明儿个就走？木有，是后儿个吧？", "明天就走？没有，是后天吧？");
        plain("中中中，那就喝茶。", "行行行，那就喝茶。");
        plain("中！那今儿个早点睡。", "行！那今天早点睡。");
        plain("路上中不中？", "路上中不中？");
        plain("中不中？", "行不行？");
        plain("中午吃的啥？去洛阳中心。", "中午吃的啥？去洛阳中心。");
        plain("Daniel 喝啥？啤酒还是白酒？", "Daniel 喝啥？啤酒还是白酒？");

        String zh = TranslationPrompt.build("中中中，", "ZH", "EN", "恁都饿了吧\n别让他喝了");
        check(zh.startsWith("前文（仅供参考，不要翻译）：\n你们都饿了吧\n别让他喝了\n\n"), "context is rewritten and labelled as reference only: " + zh);
        check(zh.endsWith("\n\n行行行，"), "the rewritten line comes last");
        check(!zh.contains("方言") && !zh.contains("＝"), "no glossary text reaches the model");

        String plainLine = TranslationPrompt.build("饺子凉了", "ZH", "EN", "");
        check(plainLine.startsWith("将以下文本翻译成英语"), "no context section when there is none: " + plainLine);

        String en = TranslationPrompt.build("Just tea, please.", "EN", "ZH", "你喝茶还是喝果汁？");
        check(en.startsWith("Earlier lines (for reference only, do not translate):\n你喝茶还是喝果汁？"), "English to Chinese context");

        check(TranslationPrompt.build("  ", "ZH", "EN", null) == null, "empty text refused");
        check(TranslationPrompt.build("Hola", "ES", "EN", null) == null, "other pairs refused");
    }
}
