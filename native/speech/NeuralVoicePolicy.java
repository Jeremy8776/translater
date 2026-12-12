package com.translater.speech;

import java.util.Collection;
import java.util.List;

/**
 * When the app's own neural voices speak instead of the phone's speech engine.
 *
 * Voice IDs carry their engine: "en-neural-lena" is a neural voice, anything else belongs to Android. JS
 * sends who should speak, best first (src/config/voiceChoice.ts); a neural voice speaks only when it is
 * asked for ahead of every system voice and its files are installed. Anything else, including a neural
 * voice that cannot read a particular text, is left to the system engine, so choosing a neural voice can
 * never make a translation go unspoken.
 *
 * Pure Java so it runs on the host.
 */
final class NeuralVoicePolicy {
    private NeuralVoicePolicy() { }

    static boolean isNeural(String id) { return id != null && id.contains("-neural-"); }

    /** The neural voice to speak with, or null to use the system engine. */
    static String choose(List<String> preferred, Collection<String> installed) {
        if (preferred == null || installed == null) return null;
        for (String wanted : preferred) {
            if (wanted == null || wanted.isEmpty()) continue;
            // A system voice asked for first outranks any neural voice after it.
            if (!isNeural(wanted)) return null;
            if (installed.contains(wanted)) return wanted;
        }
        return null;
    }

    /**
     * Whether a Chinese voice can say all of this text. The Chinese lexicons hold no Latin words, and sherpa
     * skips what it cannot find, so a name or "OK" left in a translation would vanish; such a line goes to
     * the system voice instead. Digits are fine: the models' own rules read them as Chinese numbers.
     */
    static boolean chineseReadable(String text) {
        if (text == null || text.trim().isEmpty()) return false;
        for (int index = 0; index < text.length(); index++) {
            char character = text.charAt(index);
            if ((character >= 'a' && character <= 'z') || (character >= 'A' && character <= 'Z')) return false;
        }
        return true;
    }
}
