package com.translater.recognition;

import com.k2fsa.sherpa.onnx.OfflineModelConfig;
import com.k2fsa.sherpa.onnx.OfflineQwen3AsrModelConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig;
import java.io.File;

/**
 * The sentence recogniser RollingRecognizer decodes with, kept between runs. Loading FireRed measured 3.8 to 4.0 s of
 * every start on the S24, 83% of a second start, so a run hands it back to a shelf and the next load() or warm() with
 * the same model takes it from there. It holds no state between decodes (each has its own stream), and at most one
 * owner has it at a time.
 *
 * The shelf keeps Listen's recogniser and Face to face's, because switching modes used to drop one and load the other:
 * 1.6 s one way and 4.3 s back on the S24. With too little memory free the unused one is freed before a load, as before.
 * ReplyEar shares Face to face's, which is the model it needs to tell languages apart.
 * shortcut: memory is only looked at when something is loaded, so kept recognisers hold theirs while the app idles.
 * Upgrade to freeing them under memory pressure if Android is seen killing the app in the background more often.
 */
final class SentenceModel {
    private static final ModelShelf<OfflineRecognizer> SHELF = new ModelShelf<>(OfflineRecognizer::release);

    private SentenceModel() { }

    /** Developer-only candidate: Qwen3-ASR files pushed to external files/recognition-candidates/qwen3-asr replace SenseVoice. */
    static File locateQwen3(File externalCandidates) {
        File directory = externalCandidates == null ? null : new File(externalCandidates, "qwen3-asr");
        return directory != null && new File(directory, "decoder.int8.onnx").isFile() ? directory : null;
    }

    /**
     * Load the sentence recogniser ahead of Start, as the translator is, so the first start does not
     * wait for it. Returns false when it was already loaded. Call on the thread that runs load().
     */
    static boolean warm(File directory, File qwen3, File fireRed, String language) {
        String key = key(directory, qwen3, fireRed, language);
        if (SHELF.has(key)) return false;
        keep(key, load(key, directory, qwen3, fireRed, language));
        return true;
    }

    /** The model's files and settings; a reinstalled or different pack is a different recogniser. */
    static String key(File directory, File qwen3, File fireRed, String language) {
        File model = qwen3 != null ? new File(qwen3, "encoder.int8.onnx") : fireRed != null ? new File(fireRed, "encoder.int8.onnx") : new File(directory, "model.int8.onnx");
        String settings = qwen3 != null || fireRed != null ? "" : language == null ? "" : language;
        return model.getPath() + "|" + model.length() + "|" + model.lastModified() + "|" + settings;
    }

    static void keep(String key, OfflineRecognizer recognizer) { SHELF.put(key, recognizer); }

    /** Free the recognisers not in use when the phone has too little memory for this one beside them. */
    private static void makeRoom(File... files) {
        long bytes = 0;
        for (File file : files) bytes += file.length();
        long available = 0;
        try { available = ModelShelf.available(new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get("/proc/meminfo")), java.nio.charset.StandardCharsets.US_ASCII)); }
        catch (java.io.IOException | RuntimeException unreadable) { /* Unknown counts as none, so nothing extra is kept. */ }
        boolean room = ModelShelf.roomFor(bytes, available);
        android.util.Log.i("TranslaterTiming", "rolling recogniser: " + (available >> 20) + " MB free for " + (bytes >> 20) + " MB, others " + (room ? "kept" : "freed"));
        if (!room) SHELF.clear();
    }

    static OfflineRecognizer load(String key, File directory, File qwen3, File fireRed, String language) {
        OfflineRecognizer ready = SHELF.take(key);
        if (ready != null) { android.util.Log.i("TranslaterTiming", "rolling recogniser: already loaded, reused"); return ready; }
        if (qwen3 != null) makeRoom(new File(qwen3, "encoder.int8.onnx"), new File(qwen3, "decoder.int8.onnx"));
        else if (fireRed != null) makeRoom(new File(fireRed, "encoder.int8.onnx"), new File(fireRed, "decoder.int8.onnx"));
        else makeRoom(new File(directory, "model.int8.onnx"));
        {
            OfflineModelConfig model = new OfflineModelConfig();
            if (qwen3 != null) {
                OfflineQwen3AsrModelConfig candidate = new OfflineQwen3AsrModelConfig();
                candidate.setConvFrontend(new File(qwen3, "conv_frontend.onnx").getPath());
                candidate.setEncoder(new File(qwen3, "encoder.int8.onnx").getPath());
                candidate.setDecoder(new File(qwen3, "decoder.int8.onnx").getPath());
                candidate.setTokenizer(new File(qwen3, "tokenizer").getPath());
                model.setQwen3Asr(candidate);
                android.util.Log.i("TranslaterTiming", "rolling recogniser: Qwen3-ASR candidate");
            } else if (fireRed != null) {
                com.k2fsa.sherpa.onnx.OfflineFireRedAsrModelConfig candidate = new com.k2fsa.sherpa.onnx.OfflineFireRedAsrModelConfig();
                candidate.setEncoder(new File(fireRed, "encoder.int8.onnx").getPath());
                candidate.setDecoder(new File(fireRed, "decoder.int8.onnx").getPath());
                model.setFireRedAsr(candidate);
                model.setTokens(new File(fireRed, "tokens.txt").getPath());
                android.util.Log.i("TranslaterTiming", "rolling recogniser: FireRedASR2 AED listening pack");
            } else {
                OfflineSenseVoiceModelConfig senseVoice = new OfflineSenseVoiceModelConfig();
                senseVoice.setModel(new File(directory, "model.int8.onnx").getPath());
                // Fixed at load: sherpa-onnx (checked on 1.13.7) cannot change SenseVoice's language at runtime.
                senseVoice.setLanguage(language == null ? "" : language);
                senseVoice.setUseInverseTextNormalization(true);
                model.setSenseVoice(senseVoice);
                model.setTokens(new File(directory, "tokens.txt").getPath());
            }
            model.setNumThreads(2);
            model.setProvider("cpu");
            OfflineRecognizerConfig config = new OfflineRecognizerConfig();
            config.setModelConfig(model);
            config.setDecodingMethod("greedy_search");
            return new OfflineRecognizer(null, config);
        }
    }
}
