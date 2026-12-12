package com.translater.speech;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** Host test: a neural voice speaks only when asked for first and installed, and never text it would drop words from. */
public final class NeuralVoicePolicyTest {
    private static final List<String> INSTALLED = Arrays.asList("en-neural-lena", "zh-neural-xiaolin");

    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    private static String choose(String... preferred) { return NeuralVoicePolicy.choose(Arrays.asList(preferred), INSTALLED); }

    public static void main(String[] args) {
        check("en-neural-lena".equals(choose("en-neural-lena", "en-us-x-iog-local")), "a chosen neural voice speaks");
        check(choose("en-us-x-iog-local", "en-neural-lena") == null, "a system voice asked for first is not overruled");
        check("zh-neural-xiaolin".equals(choose("zh-neural-chaowen", "zh-neural-xiaolin")), "an uninstalled neural voice falls to the next neural one");
        check(choose("zh-neural-chaowen", "cmn-cn-x-ccd-local") == null, "an uninstalled neural voice falls to the system voice");
        check("en-neural-lena".equals(choose("", null, "en-neural-lena")), "blank entries are skipped");
        check(choose() == null && NeuralVoicePolicy.choose(null, INSTALLED) == null, "no preference, no neural voice");
        check(NeuralVoicePolicy.choose(Arrays.asList("en-neural-lena"), Collections.emptyList()) == null, "nothing installed");

        check(NeuralVoicePolicy.isNeural("zh-neural-chaowen") && !NeuralVoicePolicy.isNeural("cmn-cn-x-ccd-local") && !NeuralVoicePolicy.isNeural(null), "IDs carry their engine");

        check(NeuralVoicePolicy.chineseReadable("我们3点到，一共15个人。"), "Chinese with digits is read");
        check(!NeuralVoicePolicy.chineseReadable("Daniel 说他明天想去洛阳看看。"), "a Latin name would be dropped, so the line is refused");
        check(!NeuralVoicePolicy.chineseReadable("好的，OK，没问题。"), "so would OK");
        check(!NeuralVoicePolicy.chineseReadable("  ") && !NeuralVoicePolicy.chineseReadable(null), "nothing to say");
        System.out.println("NeuralVoicePolicyTest passed");
    }
}
