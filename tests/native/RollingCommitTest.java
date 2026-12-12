package com.translater.recognition;

import java.util.List;

/** Rolling recognition must release each word once, only when stable, and as whole clauses. */
public final class RollingCommitTest {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    private static String texts(List<RollingCommit.Clause> clauses) {
        StringBuilder joined = new StringBuilder();
        for (RollingCommit.Clause clause : clauses) joined.append('[').append(clause.text).append(']');
        return joined.toString();
    }

    public static void main(String[] args) {
        // Chinese: nothing on the first decode, a clause once two decodes agree, the next clause as it stabilises.
        RollingCommit chinese = new RollingCommit();
        check(chinese.update(new String[] { "你们", "来了", "，", "快" }, new float[] { 0.1f, 0.4f, 0.6f, 0.8f }, 1000, 2000, false).isEmpty(), "first decode releases nothing");
        List<RollingCommit.Clause> first = chinese.update(new String[] { "你们", "来了", "，", "快", "进" }, new float[] { 0.1f, 0.4f, 0.6f, 0.8f, 1.0f }, 1000, 2500, false);
        check(texts(first).equals("[你们来了，]"), "agreed clause released: " + texts(first));
        check(first.get(0).fromMs == 1100 && first.get(0).toMs == 1800, "clause span covers its words: " + first.get(0).fromMs + "-" + first.get(0).toMs);
        List<RollingCommit.Clause> second = chinese.update(new String[] { "你们", "来了", "，", "快", "进来", "吧", "，" }, new float[] { 0.1f, 0.4f, 0.6f, 0.8f, 1.0f, 1.3f, 1.5f }, 1000, 3000, false);
        check(texts(second).isEmpty(), "a changed word stops agreement at the mismatch: " + texts(second));
        List<RollingCommit.Clause> third = chinese.update(new String[] { "你们", "来了", "，", "快", "进来", "吧", "，", "外面" }, new float[] { 0.1f, 0.4f, 0.6f, 0.8f, 1.0f, 1.3f, 1.5f, 1.7f }, 1000, 3500, false);
        check(texts(third).equals("[快进来吧，]"), "next clause released once stable: " + texts(third));
        List<RollingCommit.Clause> last = chinese.update(new String[] { "你们", "来了", "，", "快", "进来", "吧", "，", "外面", "冷" }, new float[] { 0.1f, 0.4f, 0.6f, 0.8f, 1.0f, 1.3f, 1.5f, 1.7f, 2.0f }, 1000, 3800, true);
        check(texts(last).equals("[外面冷]"), "finish releases the rest: " + texts(last));

        // English: word pieces rejoin, a sentence end moves the window, and carried words are not released twice.
        RollingCommit english = new RollingCommit();
        String[] opening = { "H", "ello", ".", " It", " is" };
        float[] openingStamps = { 0.1f, 0.2f, 0.4f, 0.6f, 0.8f };
        english.update(opening, openingStamps, 0, 1000, false);
        List<RollingCommit.Clause> hello = english.update(opening, openingStamps, 0, 1200, false);
        check(texts(hello).equals("[Hello.]"), "rejoined word released at its sentence mark: " + texts(hello));
        check(english.advanceMs() == 600, "window moves to the word after the sentence end: " + english.advanceMs());
        check(english.update(new String[] { " It", " is", " not" }, new float[] { 0.1f, 0.3f, 0.5f }, 500, 1500, false).isEmpty(), "a moved window needs a fresh agreement");
        check(english.update(new String[] { " It", " is", " not", " too" }, new float[] { 0.1f, 0.3f, 0.5f, 0.7f }, 500, 1800, false).isEmpty(), "no clause mark yet");
        List<RollingCommit.Clause> rest = english.update(new String[] { " It", " is", " not", " too", " cold", "." }, new float[] { 0.1f, 0.3f, 0.5f, 0.7f, 0.9f, 1.1f }, 500, 2000, true);
        check(texts(rest).equals("[It is not too cold.]"), "carried words appear exactly once: " + texts(rest));

        // The moved window splits carried words differently; they must still appear exactly once.
        RollingCommit resplit = new RollingCommit();
        String[] polite = { "不用", "客气", "。", "就当", "是" };
        float[] politeStamps = { 0.1f, 0.4f, 0.7f, 1.0f, 1.3f };
        resplit.update(polite, politeStamps, 0, 1500, false);
        check(texts(resplit.update(polite, politeStamps, 0, 1700, false)).equals("[不用客气。]"), "sentence released before the window moves");
        check(resplit.advanceMs() == 1000, "window moves to the carried words: " + resplit.advanceMs());
        resplit.update(new String[] { "就", "当", "是", "自己" }, new float[] { 0.1f, 0.2f, 0.3f, 0.5f }, 900, 1900, false);
        List<RollingCommit.Clause> home = resplit.update(new String[] { "就", "当", "是", "自己", "家", "一样", "。" },
            new float[] { 0.1f, 0.2f, 0.3f, 0.5f, 0.7f, 0.9f, 1.1f }, 900, 2200, true);
        check(texts(home).equals("[就当是自己家一样。]"), "re-split carried words appear once: " + texts(home));

        // The finish decode splits an already-released word differently; nothing is released twice.
        RollingCommit mountain = new RollingCommit();
        String[] hike = { "我们", "一起", "去", "爬山", "。" };
        float[] hikeStamps = { 0.1f, 0.3f, 0.5f, 0.6f, 0.8f };
        mountain.update(hike, hikeStamps, 0, 1000, false);
        check(texts(mountain.update(hike, hikeStamps, 0, 1100, false)).equals("[我们一起去爬山。]"), "sentence released");
        check(mountain.advanceMs() == 0, "a sentence ending at the last word keeps the window");
        List<RollingCommit.Clause> tail = mountain.update(new String[] { "我们", "一起", "去", "爬", "山", "。" },
            new float[] { 0.1f, 0.3f, 0.5f, 0.6f, 0.7f, 0.8f }, 0, 1300, true);
        check(texts(tail).isEmpty(), "a finish decode that re-splits committed words adds nothing: " + texts(tail));

        // A later decode inserts a character before committed words; the shifted tail is not released again.
        RollingCommit revised = new RollingCommit();
        String[] plan = { "太", "好", "需", "要", "我", "们", "一", "起", "去", "爬", "山。" };
        float[] planStamps = { 0.1f, 0.2f, 0.3f, 0.4f, 0.5f, 0.6f, 0.7f, 0.8f, 0.9f, 1.0f, 1.1f };
        revised.update(plan, planStamps, 0, 1300, false);
        check(texts(revised.update(plan, planStamps, 0, 1400, false)).equals("[太好需要我们一起去爬山。]"), "sentence released");
        String[] inserted = { "太", "好", "了", "需", "要", "我", "们", "一", "起", "去", "爬", "山。" };
        float[] insertedStamps = { 0.1f, 0.2f, 0.25f, 0.3f, 0.4f, 0.5f, 0.6f, 0.7f, 0.8f, 0.9f, 1.0f, 1.1f };
        check(texts(revised.update(inserted, insertedStamps, 0, 1500, false)).isEmpty(), "first revised decode adds nothing");
        check(texts(revised.update(inserted, insertedStamps, 0, 1600, false)).isEmpty(), "agreeing revised decodes add nothing");
        check(texts(revised.update(inserted, insertedStamps, 0, 1700, true)).isEmpty(), "finish adds nothing");

        // A model without timestamps (Qwen3-ASR): spans are spread over the window and the window never moves.
        RollingCommit untimed = new RollingCommit();
        String[] welcome = { "你们", "来了", "。", "快", "进来" };
        untimed.update(welcome, new float[0], 1000, 2000, false);
        List<RollingCommit.Clause> arrived = untimed.update(welcome, new float[0], 1000, 3000, false);
        check(texts(arrived).equals("[你们来了。]"), "untimed sentence released: " + texts(arrived));
        check(arrived.get(0).fromMs == 1000 && arrived.get(0).toMs == 2200, "untimed span spread over the window: " + arrived.get(0).fromMs + "-" + arrived.get(0).toMs);
        check(untimed.advanceMs() == 0, "untimed decodes keep the whole utterance");
        List<RollingCommit.Clause> inside = untimed.update(new String[] { "你们", "来了", "。", "快", "进来", "吧", "。" }, new float[0], 1000, 3500, true);
        check(texts(inside).equals("[快进来吧。]"), "the kept window does not repeat the released sentence: " + texts(inside));

        // A long clause without punctuation is not held forever.
        RollingCommit unpunctuated = new RollingCommit();
        String[] talk = { "我", "们", "明", "天" };
        unpunctuated.update(talk, new float[] { 0f, 1f, 2f, 3f }, 0, 4000, false);
        List<RollingCommit.Clause> held = unpunctuated.update(new String[] { "我", "们", "明", "天", "去" }, new float[] { 0f, 1f, 2f, 3f, 6f }, 0, 6500, false);
        check(texts(held).equals("[我们明天]"), "a clause over five seconds is released: " + texts(held));
    }
}
