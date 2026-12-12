package com.translater.speech;

import java.util.Locale;

/** Pure eligibility policy, shared by Android playback and host-side regression tests. */
final class OfflineVoicePolicy {
    private OfflineVoicePolicy() { }

    /** Language labels alone do not establish either locality or the requested Chinese variety. */
    static boolean accepts(Locale requested, Locale candidate, boolean needsNetwork, boolean notInstalled) {
        if (needsNetwork || notInstalled || requested.getLanguage().isEmpty()) return false;
        if (!requested.getLanguage().equals(candidate.getLanguage())) return false;
        if (!"zh".equals(requested.getLanguage()) || requested.getCountry().equals(candidate.getCountry())) return true;
        String region = candidate.getCountry();
        return region.isEmpty() || region.equals("CN") || region.equals("SG") || region.equals("TW");
    }
}
