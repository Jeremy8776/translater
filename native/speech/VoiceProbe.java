package com.translater.speech;

import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Set;

/**
 * Developer-only inventory of the phone's English and Chinese voices, kept out of the playback module.
 *
 * Android reports no gender and rates every voice the same, so each voice is rendered to a file here and its
 * pitch measured on the desktop (scripts/voice-pitch.py); the results are the table in src/config/voiceNames.ts.
 * Nothing here runs unless files/voice-probe.txt has been pushed over adb, and the log carries no speech content.
 */
final class VoiceProbe {
    private VoiceProbe() { }

    /** Content-free inventory for choosing male and female voices: engine, and every English and Chinese voice. */
    static void log(TextToSpeech tts) {
        try {
            android.util.Log.i("TranslaterVoices", "engine " + tts.getDefaultEngine() + ", engines " + tts.getEngines().size());
            for (TextToSpeech.EngineInfo info : tts.getEngines()) android.util.Log.i("TranslaterVoices", "installed engine " + info.name);
            Set<Voice> voices = tts.getVoices();
            if (voices == null) return;
            for (Voice voice : voices) {
                String language = voice.getLocale().getLanguage();
                if (!"en".equals(language) && !"zh".equals(language)) continue;
                Set<String> features = voice.getFeatures();
                android.util.Log.i("TranslaterVoices", "voice " + voice.getName() + " " + voice.getLocale() + " network " + voice.isNetworkConnectionRequired()
                    + " notInstalled " + (features != null && features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) + " quality " + voice.getQuality());
            }
        } catch (RuntimeException ignored) { }
    }

    /**
     * Developer-only: when files/voice-probe.txt has been pushed over adb, write one sentence in every installed
     * offline English and Chinese voice to files/voice-probe/NAME.wav, without playing anything. Android does
     * not say which voices are male or female, so their pitch is measured on the desktop instead.
     */
    static void render(TextToSpeech tts, java.io.File root) {
        if (root == null) return;
        java.io.File trigger = new java.io.File(root, "voice-probe.txt");
        if (!trigger.isFile()) return;
        // "play" reads each voice aloud to be judged by ear; "all" also renders the cloud voices, which need a
        // network and are never used in conversation but can be chosen deliberately; anything else writes files.
        boolean aloud = false;
        boolean everything = false;
        try (java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.FileReader(trigger))) {
            String first = reader.readLine();
            String word = first == null ? "" : first.trim();
            aloud = word.equalsIgnoreCase("play");
            everything = word.equalsIgnoreCase("all");
        } catch (java.io.IOException ignored) { }
        java.io.File out = new java.io.File(root, "voice-probe");
        if (!aloud && !out.isDirectory() && !out.mkdirs()) return;
        Set<Voice> voices = tts.getVoices();
        if (voices == null) return;
        // A fixed order, so voice 3 is the same voice every run however Android enumerates them.
        List<Voice> ordered = new ArrayList<>(voices);
        ordered.sort(Comparator.comparing(Voice::getName));
        int number = 0;
        for (Voice voice : ordered) {
            String language = voice.getLocale().getLanguage();
            Set<String> features = voice.getFeatures();
            boolean installed = features == null || !features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED);
            boolean usable = everything ? installed : installed && !voice.isNetworkConnectionRequired();
            if (!usable || (!"en".equals(language) && !"zh".equals(language))) continue;
            tts.setVoice(voice);
            number++;
            if (aloud) {
                // Each voice says its number and the log maps numbers to IDs; names live in src/config/voiceNames.ts.
                String line = "en".equals(language) ? "Hello, I am voice " + number + "." : "你好，我是" + number + "号声音。";
                android.util.Log.i("TranslaterVoices", "voice " + number + " is " + voice.getName());
                tts.speak(line, TextToSpeech.QUEUE_ADD, new android.os.Bundle(), "say-" + voice.getName());
            } else {
                String sentence = "en".equals(language) ? "Come on, everyone, sit down. The dumplings are almost ready." : "来来来，都坐下吧，饺子马上就出锅了。";
                tts.synthesizeToFile(sentence, new android.os.Bundle(), new java.io.File(out, voice.getName() + ".wav"), "probe-" + voice.getName());
            }
        }
        android.util.Log.i("TranslaterVoices", aloud ? "voice probe speaking " + number + " voices" : "voice probe queued in " + out);
    }
}
