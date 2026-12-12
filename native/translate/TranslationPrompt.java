package com.translater.translate;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Hy-MT2 prompts, following the model card, with the conversation so far as reference.
 *
 * Measured on the family-zh clauses the S24 committed (docs/FLUID_INTERPRETATION.md), with the phone's
 * greedy decoding on the desktop:
 * - The previous lines fix pronouns and tense ("考上哪了" as "Where did she get in?"), but given as plain
 *   context the model translated them too ("中午吃的撒" as "The dumplings are about to be cooked. You must
 *   be hungry now."). Labelled as reference only ("前文（仅供参考，不要翻译）") it did not.
 * - Henan dialect read as Mandarin ("中中中" as "Mmhm", "得劲" as "effective"). A glossary in the prompt fixed
 *   the words but was itself translated ("中中中" as "Okay, okay, okay; what = what; white = don't") and
 *   lengthened every prompt, so unambiguous dialect words are rewritten into Mandarin before translation
 *   instead. The screen keeps the words as heard; only the translator's input changes.
 * The rewrite applies only when translating Chinese into English. English into Chinese uses the same
 * reference-only label, which has not been benched. Pure Java so it runs on the host.
 */
final class TranslationPrompt {
    /**
     * Dialect word and its Mandarin reading. 得劲 also means comfortable, but the acceptance set is family
     * meals, where it means tasty ("得劲不得劲" rewritten as 好不好 translated as a vague "How's that?").
     */
    static final String[][] DIALECT = {
        { "得劲", "好吃" }, { "恁", "你们" }, { "木有", "没有" }, { "明儿个", "明天" }, { "后儿个", "后天" },
        { "夜儿个", "昨天" }, { "今儿个", "今天" },
    };
    /** 中 means okay only standing alone: 中, 中中中, 中不中; never inside 中午, 中间 or 洛阳中心. */
    private static final Pattern OKAY = Pattern.compile("(?<![\\u4e00-\\u9fff])中(?:中+|不中)?(?![\\u4e00-\\u9fff])");

    private TranslationPrompt() { }

    /** context is earlier lines, newline-separated, oldest first; empty for none. Null for any other pair. */
    static String build(String text, String from, String to, String context) {
        if (text == null || text.trim().isEmpty()) return null;
        String earlier = context == null ? "" : context.trim();
        if ("ZH".equals(from) && "EN".equals(to)) {
            String plainEarlier = plain(earlier);
            return (plainEarlier.isEmpty() ? "" : "前文（仅供参考，不要翻译）：\n" + plainEarlier + "\n\n")
                + "将以下文本翻译成英语，注意只需要输出翻译后的结果，不要额外解释：\n\n" + plain(text);
        }
        if ("EN".equals(from) && "ZH".equals(to)) {
            return (earlier.isEmpty() ? "" : "Earlier lines (for reference only, do not translate):\n" + earlier + "\n\n")
                + "Translate the following text into Chinese. Note that you should only output the translated result without any additional explanation:\n\n" + text;
        }
        return null;
    }

    /** Henan dialect words rewritten as the Mandarin a translator understands. */
    static String plain(String text) {
        String result = text;
        for (String[] entry : DIALECT) result = result.replace(entry[0], entry[1]);
        Matcher matcher = OKAY.matcher(result);
        StringBuffer rewritten = new StringBuffer();
        while (matcher.find()) matcher.appendReplacement(rewritten, matcher.group().replace('中', '行'));
        matcher.appendTail(rewritten);
        return rewritten.toString();
    }
}
