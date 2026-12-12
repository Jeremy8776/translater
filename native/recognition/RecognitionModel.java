package com.translater.recognition;

import android.content.Context;
import com.k2fsa.sherpa.onnx.OnlineRecognizer;
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig;
import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.json.JSONArray;
import org.json.JSONObject;

/** The same pinned manifest governs desktop provisioning and native model loading. */
public final class RecognitionModel {
    private RecognitionModel() { }

    /** Fail closed before JNI sees missing, truncated or modified model files. */
    public static File verify(Context context, boolean checksum) throws Exception {
        JSONObject manifest = manifest(context);
        File root = root(context, manifest);
        JSONArray files = manifest.getJSONArray("files");
        for (int index = 0; index < files.length(); index++) {
            JSONObject entry = files.getJSONObject(index);
            File file = new File(root, entry.getString("name"));
            if (!file.getCanonicalPath().startsWith(root.getCanonicalPath() + File.separator)
                    || !file.isFile() || file.length() != entry.getLong("bytes")) {
                throw new IllegalStateException("MODEL_MISSING");
            }
            if (checksum && !digest(file).equals(entry.getString("sha256"))) {
                throw new IllegalStateException("MODEL_CORRUPT");
            }
        }
        return root;
    }

    /** Whether the pack on disk is exactly what last passed its SHA-256 check; see VerifiedStamp. */
    public static boolean verifiedBefore(Context context) {
        try { return stamp(context).matches(integrity(context).getString(VERIFIED, "")); }
        catch (Exception error) { return false; }
    }

    /** Call straight after verify(context, true) succeeds, so the next start can skip the hashing. */
    public static void rememberVerified(Context context) {
        try { integrity(context).edit().putString(VERIFIED, stamp(context).value()).apply(); }
        catch (Exception ignored) { /* Not remembered: the next start hashes again, which is safe. */ }
    }

    private static final String VERIFIED = "streaming-pack";

    private static android.content.SharedPreferences integrity(Context context) {
        return context.getSharedPreferences("recognition-integrity", Context.MODE_PRIVATE);
    }

    private static VerifiedStamp stamp(Context context) throws Exception {
        JSONObject manifest = manifest(context);
        File root = root(context, manifest);
        VerifiedStamp stamp = new VerifiedStamp(manifest.getString("id"));
        JSONArray files = manifest.getJSONArray("files");
        for (int index = 0; index < files.length(); index++) {
            JSONObject entry = files.getJSONObject(index);
            File file = new File(root, entry.getString("name"));
            stamp.add(entry.getString("name"), file.length(), file.lastModified(), entry.getString("sha256"));
        }
        return stamp;
    }

    /**
     * The optional sentence model (SenseVoice plus Silero VAD), or null when it is not provisioned.
     * App-private storage is preferred; the app's external files directory is also accepted so a
     * release build can be provisioned over USB while offline. Sizes are checked here; hashes are
     * checked when the files are installed, keeping session start fast.
     */
    public static File locateSentenceModel(Context context) {
        return locatePack(context, "sentence-model.json");
    }

    /**
     * The Chinese listening pack (FireRedASR2 AED), used by Listen instead of SenseVoice when present: 21% against
     * 38% on the S24 across the table, decoded once per utterance (docs/FLUID_INTERPRETATION.md). Same roots and
     * size checks as the sentence pack.
     */
    public static File locateListenModel(Context context) {
        return locatePack(context, "listen-model.json");
    }

    private static File locatePack(Context context, String asset) {
        try {
            JSONObject manifest = manifest(context, asset);
            String id = manifest.getString("id");
            File external = context.getExternalFilesDir("recognition-models");
            File[] roots = { new File(context.getFilesDir(), "recognition-models/" + id), external == null ? null : new File(external, id) };
            JSONArray files = manifest.getJSONArray("files");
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

    /** Optional voiceprint model; absence disables identity without blocking recognition. */
    public static File locateSpeakerModel(Context context) {
        try {
            JSONObject manifest = manifest(context, "speaker-model.json");
            String id = manifest.getString("id");
            String name = manifest.getJSONArray("files").getJSONObject(0).getString("name");
            File external = context.getExternalFilesDir("speaker-models");
            File[] roots = { new File(context.getFilesDir(), "speaker-models/" + id), external == null ? null : new File(external, id) };
            for (File root : roots) {
                if (root == null) continue;
                File model = new File(root, name);
                if (model.isFile() && model.length() == manifest.getJSONArray("files").getJSONObject(0).getLong("bytes")) return model;
            }
        } catch (Exception ignored) { }
        return null;
    }

    /** The manifest bundled as an asset, shared by verification and the in-app installer. */
    public static JSONObject manifest(Context context) throws Exception {
        return manifest(context, "recognition-model.json");
    }

    public static JSONObject manifest(Context context, String asset) throws Exception {
        try (java.io.InputStream input = context.getAssets().open(asset)) {
            java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int size;
            while ((size = input.read(buffer)) != -1) bytes.write(buffer, 0, size);
            return new JSONObject(new String(bytes.toByteArray(), StandardCharsets.UTF_8));
        }
    }

    public static File root(Context context, JSONObject manifest) throws Exception {
        return new File(context.getFilesDir(), "recognition-models/" + manifest.getString("id"));
    }

    /** Stream hashing avoids holding a 182 MB encoder in the Java heap. */
    private static String digest(File file) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (FileInputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[65536];
            int size;
            while ((size = input.read(buffer)) != -1) sha.update(buffer, 0, size);
        }
        StringBuilder value = new StringBuilder();
        for (byte item : sha.digest()) value.append(String.format(java.util.Locale.ROOT, "%02x", item & 255));
        return value.toString();
    }

    /** Configuration matches the pinned bilingual Zipformer transducer, with CPU execution. */
    public static OnlineRecognizer load(File directory) {
        OnlineRecognizerConfig config = new OnlineRecognizerConfig();
        config.getModelConfig().getTransducer().setEncoder(new File(directory, "encoder-epoch-99-avg-1.int8.onnx").getPath());
        config.getModelConfig().getTransducer().setDecoder(new File(directory, "decoder-epoch-99-avg-1.int8.onnx").getPath());
        config.getModelConfig().getTransducer().setJoiner(new File(directory, "joiner-epoch-99-avg-1.int8.onnx").getPath());
        config.getModelConfig().setTokens(new File(directory, "tokens.txt").getPath());
        config.getModelConfig().setModelType("zipformer");
        config.getModelConfig().setNumThreads(2);
        config.getModelConfig().setProvider("cpu");
        config.setEnableEndpoint(true);
        // A phrase ends 0.8 s after speech rather than the native 1.2 to 1.4 s, which was most of
        // the wait before translation. Rule 1 (silence with no speech) and rule 3 (20 s cap) keep
        // sherpa's documented defaults. Mid-sentence pauses longer than 0.8 s will now split.
        config.setEndpointConfig(new com.k2fsa.sherpa.onnx.EndpointConfig(
            new com.k2fsa.sherpa.onnx.EndpointRule(false, 2.4f, 0f),
            new com.k2fsa.sherpa.onnx.EndpointRule(true, 0.8f, 0f),
            new com.k2fsa.sherpa.onnx.EndpointRule(false, 0f, 20f)));
        config.setDecodingMethod("greedy_search");
        return new OnlineRecognizer(null, config);
    }
}
