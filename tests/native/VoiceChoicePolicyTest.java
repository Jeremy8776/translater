package com.translater.speech;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** Host test: the first preferred voice that is installed speaks, and a cloud voice only with a network. */
public final class VoiceChoicePolicyTest {
    private static final List<String> NAMES = Arrays.asList("en-us-x-iog-local", "en-us-x-iog-network", "en-us-x-iol-local");
    private static final List<Boolean> NETWORK = Arrays.asList(false, true, false);

    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    private static int choose(boolean network, String... preferred) {
        return VoiceChoicePolicy.choose(NAMES, NETWORK, Arrays.asList(preferred), network);
    }

    public static void main(String[] args) {
        check(choose(false, "en-us-x-iog-local") == 0, "a voice on the phone is simply used");
        check(choose(true, "en-us-x-iog-network", "en-us-x-iog-local") == 1, "the cloud copy speaks while cloud is allowed and online");
        check(choose(false, "en-us-x-iog-network", "en-us-x-iog-local") == 0, "without a network the same speaker's phone copy takes over");
        check(choose(false, "en-us-x-iog-network") == -1, "a cloud voice alone never speaks without a network");
        check(choose(true, "en-gb-x-gone-local", "en-us-x-iol-local") == 2, "an uninstalled choice falls to the next preference");
        check(choose(true, "en-gb-x-gone-local") == -1, "nothing installed leaves it to the default");
        check(choose(true, "", null, "en-us-x-iol-local") == 2, "blank entries are skipped");
        check(VoiceChoicePolicy.choose(NAMES, NETWORK, Collections.emptyList(), true) == -1, "no preference, no choice");
        check(VoiceChoicePolicy.choose(null, NETWORK, Arrays.asList("en-us-x-iog-local"), true) == -1, "no candidates, no choice");
        check(VoiceChoicePolicy.choose(NAMES, NETWORK, null, true) == -1, "no list, no choice");
        System.out.println("VoiceChoicePolicyTest passed");
    }
}
