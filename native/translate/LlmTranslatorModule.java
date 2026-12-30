package com.translater.translate;

import android.content.Context;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * Offline Chinese/English translation with Hy-MT2-1.8B (Apache 2.0) through llama.cpp.
 *
 * On desktop replays of the S24 trials it kept the meaning ML Kit lost ("红烧肉" as braised pork,
 * "How many did you make?" as 你做了多少个) and recovered some misrecognised lines
 * (docs/FLUID_INTERPRETATION.md). The model file is installed by the in-app installer or pushed over
 * USB; this module never downloads. The screen loads it ahead of use (load), or the first translation does, and it
 * stays loaded for the session.
 *
 * Invariants: one worker thread owns loading and translation, so the model is never loaded twice and
 * native calls never overlap; only English and Chinese are accepted; readiness checks file size only.
 */
public final class LlmTranslatorModule extends ReactContextBaseJavaModule {
    private static final boolean LOADED = loadLibrary();
    /** Four threads leave cores for the recognisers running at the same time. */
    private static final int THREADS = 4;
    private static final int CONTEXT = 1024;
    private static final int MAX_TOKENS = 256;
    /**
     * The NPU (docs/FLUID_INTERPRETATION.md, "Hy-MT2 on the Hexagon NPU" and "Translation checklist"):
     * the installed model loads with every layer on the Hexagon NPU when the APK carries the NPU-side
     * library as an asset (Android sync copies it from scripts/build-translator-hexagon.ps1). The library
     * is copied to app storage, where the phone's DSP loader can read it. If the NPU load fails, or the
     * asset is absent (a CPU-only build), the same model loads on the CPU.
     */
    private static final String NPU_LIBRARY = "libggml-htp-v75.so";
    private static final int NPU_LAYERS = 99;
    private static final int CPU_LAYERS = 0;

    private final ReactApplicationContext context;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private long handle;

    public LlmTranslatorModule(ReactApplicationContext context) {
        super(context);
        this.context = context;
    }

    @Override public String getName() { return "LlmTranslator"; }

    private static boolean loadLibrary() {
        try { System.loadLibrary("translater_llm"); return true; }
        catch (UnsatisfiedLinkError error) { return false; }
    }

    /** Whether the runtime and a complete model file are on this phone; never downloads or loads. */
    @ReactMethod public void ready(Promise promise) {
        promise.resolve(LOADED && locate(context) != null);
    }

    /**
     * Load the model now rather than on the first translation, which otherwise waits about 2 s on the S24.
     * Runs on the worker, so a translation queued behind it simply finds the model loaded.
     */
    @ReactMethod public void load(Promise promise) {
        worker.execute(() -> {
            try { promise.resolve(ensureLoaded()); }
            catch (RuntimeException error) { promise.resolve(false); }
        });
    }

    /** Translate between English ("EN") and Chinese ("ZH"); context is earlier lines, newline-separated, or empty. */
    @ReactMethod public void translate(String text, String from, String to, String context, Promise promise) {
        worker.execute(() -> {
            try {
                String prompt = TranslationPrompt.build(text, from, to, context);
                if (prompt == null) { promise.reject("UNSUPPORTED", "Only English and Chinese are translated offline by this engine."); return; }
                if (!ensureLoaded()) { promise.reject("MODEL", "The offline translation model is not installed."); return; }
                long began = android.os.SystemClock.elapsedRealtime();
                byte[] outputBytes = nativeTranslate(handle, prompt.getBytes(StandardCharsets.UTF_8), MAX_TOKENS);
                if (outputBytes == null) { promise.reject("TRANSLATE", "The phrase could not be translated."); return; }
                // Output length separates a model that ran away generating from a phone that stalled: one 14-character
                // line took 10.7 s where similar lines take about 1.1 s, and nothing else was logged during it.
                String output = new String(outputBytes, StandardCharsets.UTF_8).trim();
                android.util.Log.i("TranslaterTiming", "llm translation " + text.length() + " chars in "
                    + (android.os.SystemClock.elapsedRealtime() - began) + " ms, out " + output.length() + " chars"
                    + (context == null || context.isEmpty() ? ", no context" : ""));
                promise.resolve(output);
            } catch (RuntimeException error) {
                promise.reject("TRANSLATE", "The phrase could not be translated.");
            }
        });
    }

    private boolean ensureLoaded() {
        if (handle != 0) return true;
        if (!LOADED) return false;
        File model = locate(context);
        if (model == null) return false;
        File library = npuLibrary(context);
        if (library != null) {
            try {
                android.system.Os.setenv("ADSP_LIBRARY_PATH", library.getParent(), true);
                load(model, NPU_LAYERS, "npu");
            } catch (android.system.ErrnoException error) {
                android.util.Log.w("TranslaterTiming", "llm npu skipped: " + error.getMessage());
            }
            if (handle != 0) return true;
        }
        load(model, CPU_LAYERS, "cpu");
        return handle != 0;
    }

    private void load(File model, int layers, String label) {
        long began = android.os.SystemClock.elapsedRealtime();
        try (ReadAhead ahead = new ReadAhead(model)) { handle = nativeLoad(model.getPath(), THREADS, CONTEXT, layers); }
        android.util.Log.i("TranslaterTiming", "llm model load (" + label + ") " + (handle != 0 ? "ok" : "failed") + " in "
            + (android.os.SystemClock.elapsedRealtime() - began) + " ms");
    }

    /**
     * The NPU-side library copied from the APK's assets to app storage, or null when the APK has none
     * or the copy fails. Copied again only when its size differs, so an app update replaces it.
     */
    private static File npuLibrary(Context context) {
        File target = new File(context.getFilesDir(), "npu/" + NPU_LIBRARY);
        try (android.content.res.AssetFileDescriptor asset = context.getAssets().openFd(NPU_LIBRARY)) {
            if (target.isFile() && target.length() == asset.getLength()) return target;
        } catch (java.io.IOException compressedOrAbsent) {
            // openFd fails for a compressed asset; the copy below still works, and fails for an absent one.
        }
        File partial = new File(target.getPath() + ".part");
        try (java.io.InputStream input = context.getAssets().open(NPU_LIBRARY)) {
            if (!target.getParentFile().isDirectory() && !target.getParentFile().mkdirs()) return null;
            try (java.io.OutputStream output = new java.io.FileOutputStream(partial)) {
                byte[] buffer = new byte[65536];
                int size;
                while ((size = input.read(buffer)) != -1) output.write(buffer, 0, size);
            }
            if (target.exists() && !target.delete()) return null;
            return partial.renameTo(target) ? target : null;
        } catch (java.io.IOException absent) {
            return null;
        }
    }

    /**
     * The installed model: app-private storage from the in-app installer, or the app's external files
     * directory for provisioning over USB. Sizes are checked here; hashes when the installer writes it.
     */
    static File locate(Context context) {
        try {
            JSONObject manifest = manifest(context);
            String id = manifest.getString("id");
            JSONObject entry = manifest.getJSONArray("files").getJSONObject(0);
            File external = context.getExternalFilesDir("translation-models");
            File[] roots = { new File(context.getFilesDir(), "translation-models/" + id), external == null ? null : new File(external, id) };
            for (File root : roots) {
                if (root == null) continue;
                File model = new File(root, entry.getString("name"));
                if (model.isFile() && model.length() == entry.getLong("bytes")) return model;
            }
        } catch (Exception ignored) { }
        return null;
    }

    private static JSONObject manifest(Context context) throws Exception {
        try (java.io.InputStream input = context.getAssets().open("translation-model.json")) {
            java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int size;
            while ((size = input.read(buffer)) != -1) bytes.write(buffer, 0, size);
            return new JSONObject(new String(bytes.toByteArray(), StandardCharsets.UTF_8));
        }
    }

    @Override public void invalidate() {
        worker.execute(() -> { if (handle != 0) { nativeFree(handle); handle = 0; } });
        worker.shutdown();
        super.invalidate();
    }

    private static native long nativeLoad(String path, int threads, int contextSize, int gpuLayers);
    private static native byte[] nativeTranslate(long handle, byte[] prompt, int maxTokens);
    private static native void nativeFree(long handle);
}
