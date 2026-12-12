package com.translater.speech;

import java.util.List;

/**
 * Which installed voice speaks, given the voices JS asked for, best first.
 *
 * Every rule about preference (the speaker chosen in Settings, the measured pick for a gender) lives in JS
 * (src/config/voiceChoice.ts). This only enforces what the phone alone knows: whether a voice is installed,
 * and whether one that synthesises in Google's cloud may be used right now. A cloud voice cannot speak in
 * airplane mode or on a network that cannot reach Google, so it is skipped unless the cloud switch is on and
 * the phone is online; the same speaker's copy on the phone follows it in the list and takes over.
 *
 * Pure Java so it runs on the host.
 */
final class VoiceChoicePolicy {
    private VoiceChoicePolicy() { }

    /**
     * names and needsNetwork describe the installed candidates, in the same order. Returns the index of the
     * first preferred voice that may speak, or -1 to leave it to the phone's default offline voice.
     */
    static int choose(List<String> names, List<Boolean> needsNetwork, List<String> preferred, boolean network) {
        if (names == null || preferred == null) return -1;
        for (String wanted : preferred) {
            if (wanted == null || wanted.isEmpty()) continue;
            int index = names.indexOf(wanted);
            if (index >= 0 && (network || !needsNetwork.get(index))) return index;
        }
        return -1;
    }
}
