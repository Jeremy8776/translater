package com.translater.speech;

import android.content.Context;
import android.os.SystemClock;
import android.util.Log;
import com.k2fsa.sherpa.onnx.GeneratedAudio;
import com.k2fsa.sherpa.onnx.GenerationConfig;
import com.k2fsa.sherpa.onnx.OfflineTts;
import com.k2fsa.sherpa.onnx.OfflineTtsConfig;
import com.translater.recognition.RecognitionModel;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The app's own neural voices: sherpa-onnx text to speech from the pack in config/neural-voice.json.
 *
 * It only makes a WAV file. OfflineSpeechModule plays that file down the same path as a system voice, so
 * routing, the echo reference and turn-taking do not know which engine spoke. Every failure here (pack
 * not installed, a word with no pronunciation, a model that will not load, no audio) is reported as false
 * and the caller speaks the line with the system voice instead.
 *
 * Models load on first use and stay loaded: the bilingual Matcha model and its vocoder take about 150 MB,
 * the Piper voice about 90 MB (docs/FLUID_INTERPRETATION.md, 8 December 2026). One worker thread does all
 * loading and synthesis, so models are never shared between threads and the main thread never waits.
 */
final class NeuralVoices {
    interface Done { void result(boolean spoken); }

    /** Two threads: recognition and translation need the other cores, and the models gain little from more. */
    private static final int THREADS = 2;
    private static final String MANIFEST = "neural-voice.json";

    private final Context context;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Map<String, OfflineTts> loaded = new HashMap<>();
    private JSONObject manifest;
    private EnglishPhonemes english;

    NeuralVoices(Context context) { this.context = context; }

    private synchronized JSONObject manifest() throws Exception {
        if (manifest == null) manifest = RecognitionModel.manifest(context, MANIFEST);
        return manifest;
    }

    /**
     * Where the pack is, or null until every file is present at its pinned size. App storage first; the app's
     * external files folder is also accepted so a build can be provisioned over USB. Hashes were checked on install.
     */
    private File root() {
        try {
            JSONObject pack = manifest();
            File external = context.getExternalFilesDir("voice-models");
            File[] roots = { new File(context.getFilesDir(), "voice-models/" + pack.getString("id")),
                external == null ? null : new File(external, pack.getString("id")) };
            JSONArray files = pack.getJSONArray("files");
            for (File root : roots) {
                if (root == null) continue;
                boolean complete = true;
                for (int index = 0; index < files.length() && complete; index++) {
                    JSONObject entry = files.getJSONObject(index);
                    File file = new File(root, entry.getString("name"));
                    complete = file.isFile() && file.length() == entry.getLong("bytes");
                }
                if (complete) return root;
            }
        } catch (Exception ignored) { }
        return null;
    }

    /** The installed neural voices for a language ("en", "zh"), or every one when language is null. */
    List<String> installed(String language) {
        List<String> ids = new ArrayList<>();
        if (root() == null) return ids;
        try {
            JSONArray voices = manifest().getJSONArray("voices");
            for (int index = 0; index < voices.length(); index++) {
                JSONObject voice = voices.getJSONObject(index);
                if (language == null || language.equals(voice.getString("language"))) ids.add(voice.getString("id"));
            }
        } catch (Exception ignored) { }
        return ids;
    }

    private JSONObject voice(String id) throws Exception {
        JSONArray voices = manifest().getJSONArray("voices");
        for (int index = 0; index < voices.length(); index++) {
            if (id.equals(voices.getJSONObject(index).getString("id"))) return voices.getJSONObject(index);
        }
        throw new IllegalStateException("No such voice");
    }

    /** Load these voices' models ahead of the first line, so a conversation does not open with a 1 to 3 s wait. */
    void warm(List<String> ids) {
        worker.execute(() -> {
            File root = root();
            if (root == null) return;
            for (String id : ids) {
                try {
                    JSONObject voice = voice(id);
                    model(root, voice.getString("model"));
                    if (voice.has("english")) english(root, voice.getString("english"));
                } catch (Exception | UnsatisfiedLinkError error) {
                    Log.w("TranslaterTiming", "speech neural " + id + " could not load: " + error.getMessage());
                }
            }
        });
    }

    /** Write text spoken by this voice to out as a 16-bit WAV. done is called on the worker thread. */
    void synthesise(String id, String text, float rate, File out, Done done) {
        worker.execute(() -> {
            boolean spoken = false;
            try {
                spoken = speak(id, text, rate, out);
            } catch (Exception | UnsatisfiedLinkError error) {
                Log.w("TranslaterTiming", "speech neural " + id + " failed: " + error.getMessage());
            }
            if (!spoken) out.delete();
            done.result(spoken);
        });
    }

    private boolean speak(String id, String text, float rate, File out) throws Exception {
        File root = root();
        if (root == null) return false;
        JSONObject voice = voice(id);
        long began = SystemClock.elapsedRealtime();
        OfflineTts tts = model(root, voice.getString("model"));
        long ready = SystemClock.elapsedRealtime();
        float speed = Math.max(0.5f, Math.min(2.0f, rate));
        int speaker = voice.optInt("speaker", 0);
        GeneratedAudio audio;
        if (voice.has("english")) {
            int[][] phonemes = english(root, voice.getString("english")).phonemise(text);
            if (phonemes == null) { Log.i("TranslaterTiming", "speech neural " + id + " cannot read this line, system voice instead"); return false; }
            GenerationConfig config = new GenerationConfig();
            config.setSid(speaker);
            config.setSpeed(speed);
            config.setPhonemeCodepoints(phonemes);
            audio = tts.generateWithConfig("", config);
        } else {
            if (!NeuralVoicePolicy.chineseReadable(text)) { Log.i("TranslaterTiming", "speech neural " + id + " cannot read this line, system voice instead"); return false; }
            audio = tts.generate(text, speaker, speed);
        }
        float[] samples = audio == null ? null : audio.getSamples();
        if (samples == null || samples.length == 0 || audio.getSampleRate() < 8000) return false;
        try (FileOutputStream stream = new FileOutputStream(out)) { stream.write(WavPcm.encode(samples, audio.getSampleRate())); }
        long finished = SystemClock.elapsedRealtime();
        long speech = samples.length * 1000L / audio.getSampleRate();
        // Synthesis time is the wait before the listener hears anything: the whole line is made before it plays.
        Log.i("TranslaterTiming", "speech neural " + id + " synthesis " + (finished - ready) + " ms for " + speech + " ms of speech, "
            + text.length() + " characters" + (ready - began > 50 ? ", model load " + (ready - began) + " ms" : ""));
        return true;
    }

    /** Worker thread only. */
    private OfflineTts model(File root, String name) throws Exception {
        OfflineTts tts = loaded.get(name);
        if (tts != null) return tts;
        JSONObject model = manifest().getJSONObject("models").getJSONObject(name);
        OfflineTtsConfig config = new OfflineTtsConfig();
        String file = path(root, model.getString("model"));
        String tokens = path(root, model.getString("tokens"));
        String lexicon = path(root, model.getString("lexicon"));
        if ("matcha".equals(model.getString("kind"))) {
            config.getModel().getMatcha().setAcousticModel(file);
            config.getModel().getMatcha().setVocoder(path(root, model.getString("vocoder")));
            config.getModel().getMatcha().setTokens(tokens);
            config.getModel().getMatcha().setLexicon(lexicon);
        } else {
            config.getModel().getVits().setModel(file);
            config.getModel().getVits().setTokens(tokens);
            config.getModel().getVits().setLexicon(lexicon);
        }
        config.getModel().setNumThreads(THREADS);
        config.getModel().setProvider("cpu");
        JSONArray rules = model.optJSONArray("rules");
        StringBuilder fsts = new StringBuilder();
        for (int index = 0; rules != null && index < rules.length(); index++) fsts.append(index == 0 ? "" : ",").append(path(root, rules.getString(index)));
        config.setRuleFsts(fsts.toString());
        // One clause at a time keeps memory flat however long a merged translation is.
        config.setMaxNumSentences(1);
        long began = SystemClock.elapsedRealtime();
        tts = new OfflineTts(null, config);
        Log.i("TranslaterTiming", "speech neural model " + name + " loaded in " + (SystemClock.elapsedRealtime() - began) + " ms");
        loaded.put(name, tts);
        return tts;
    }

    /** Worker thread only. The lexicon is about 180,000 words, read once. */
    private EnglishPhonemes english(File root, String lexicon) throws Exception {
        if (english != null) return english;
        long began = SystemClock.elapsedRealtime();
        Map<String, String> words;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream(path(root, lexicon)), StandardCharsets.UTF_8))) {
            words = EnglishPhonemes.parse(() -> reader.lines().iterator());
        }
        Map<String, String> names = new HashMap<>();
        JSONObject listed = manifest().optJSONObject("names");
        if (listed != null) for (Iterator<String> keys = listed.keys(); keys.hasNext();) { String key = keys.next(); names.put(key, listed.getString(key)); }
        english = new EnglishPhonemes(words, names);
        Log.i("TranslaterTiming", "speech neural lexicon " + words.size() + " words read in " + (SystemClock.elapsedRealtime() - began) + " ms");
        return english;
    }

    /** Manifest names are plain file names; anything that would leave the pack folder is refused. */
    private static String path(File root, String name) {
        if (!name.matches("[A-Za-z0-9][A-Za-z0-9._-]*")) throw new IllegalStateException("MANIFEST");
        return new File(root, name).getPath();
    }

    void close() {
        worker.execute(() -> {
            for (OfflineTts tts : loaded.values()) tts.release();
            loaded.clear();
            english = null;
        });
        worker.shutdown();
    }
}
