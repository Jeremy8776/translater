package com.translater.recognition;

import com.k2fsa.sherpa.onnx.OfflineModelConfig;
import com.k2fsa.sherpa.onnx.OfflineQwen3AsrModelConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig;
import java.io.File;

/**
 * The sentence recogniser RollingRecognizer decodes with, kept between runs. Loading FireRed measured 3.8 to 4.0 s of
 * every start on the S24, 83% of a second start, so a run hands it back to a one-slot cache and the next load() or
 * warm() with the same model takes it from there. It holds no state between decodes (each has its own stream), and at
 * most one owner has it at a time.
 * shortcut: the kept recogniser is only freed by loading a different one or the process ending, so it holds its memory
 * while the app idles. Upgrade to freeing it under memory pressure if Android is seen killing the app in the
 * background more often.
 */
final class SentenceModel {
    private static OfflineRecognizer kept;
    private static String keptKey = "";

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
        synchronized (SentenceModel.class) { if (kept != null && key.equals(keptKey)) return false; }
        keep(key, load(key, directory, qwen3, fireRed, language));
        return true;
    }

    /** The model's files and settings; a reinstalled or different pack is a different recogniser. */
    static String key(File directory, File qwen3, File fireRed, String language) {
        File model = qwen3 != null ? new File(qwen3, "encoder.int8.onnx") : fireRed != null ? new File(fireRed, "encoder.int8.onnx") : new File(directory, "model.int8.onnx");
        String settings = qwen3 != null || fireRed != null ? "" : language == null ? "" : language;
        return model.getPath() + "|" + model.length() + "|" + model.lastModified() + "|" + settings;
    }

    private static synchronized OfflineRecognizer take(String key) {
        if (kept == null) return null;
        OfflineRecognizer found = kept;
        kept = null;
        if (key.equals(keptKey)) return found;
        // A different model is wanted: free this one first, so two are never in memory together.
        found.release();
        return null;
    }

    static synchronized void keep(String key, OfflineRecognizer recognizer) {
        if (kept != null) kept.release();
        kept = recognizer;
        keptKey = key;
    }

    static OfflineRecognizer load(String key, File directory, File qwen3, File fireRed, String language) {
        OfflineRecognizer ready = take(key);
        if (ready != null) { android.util.Log.i("TranslaterTiming", "rolling recogniser: already loaded, reused"); return ready; }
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
