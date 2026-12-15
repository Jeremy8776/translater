package com.translater.recognition;

import android.os.SystemClock;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import java.io.FilterInputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * User-initiated download of the pinned recognition files, for a clean install prepared before
 * travel. Readiness checks and conversation start never call this, so no session touches the
 * network. Verification and staging rules live in ModelInstaller.
 */
public final class RecognitionInstallerModule extends ReactContextBaseJavaModule {
    private final ReactApplicationContext context;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicInteger generation = new AtomicInteger();
    private final AtomicBoolean running = new AtomicBoolean();
    private volatile HttpURLConnection connection;

    public RecognitionInstallerModule(ReactApplicationContext context) {
        super(context);
        this.context = context;
    }
    @Override public String getName() { return "RecognitionInstaller"; }

    /**
     * Install one pinned pack. Resolves true when installed, false when cancelled.
     */
    @ReactMethod public void install(String pack, Promise promise) {
        if (!running.compareAndSet(false, true)) { promise.reject("BUSY", "The speech files are already downloading."); return; }
        final int token = generation.incrementAndGet();
        if (!"base".equals(pack) && !"sentence".equals(pack) && !"speaker".equals(pack) && !"translation".equals(pack) && !"listen".equals(pack) && !"voice".equals(pack)) {
            running.set(false); promise.reject("MANIFEST", "That speech pack does not exist."); return;
        }
        final String manifestName = "sentence".equals(pack) ? "sentence-model.json"
            : "listen".equals(pack) ? "listen-model.json"
            : "speaker".equals(pack) ? "speaker-model.json"
            : "voice".equals(pack) ? "neural-voice.json"
            : "translation".equals(pack) ? "translation-model.json" : "recognition-model.json";
        worker.execute(() -> {
            try {
                JSONObject manifest = RecognitionModel.manifest(context, manifestName);
                String base = manifest.optString("baseUrl", "");
                JSONArray files = manifest.getJSONArray("files");
                List<ModelInstaller.Entry> entries = new ArrayList<>();
                java.util.Map<String, String> urls = new java.util.HashMap<>();
                for (int index = 0; index < files.length(); index++) {
                    JSONObject file = files.getJSONObject(index);
                    // A local file (a voice made from one person's recordings) is never downloaded: it is copied
                    // over USB, and NeuralVoices offers its voice only once it is there.
                    if (file.optBoolean("local", false)) continue;
                    String name = file.getString("name");
                    // Each file may pin its own immutable address; otherwise it lives under the manifest base.
                    String url = file.optString("url", base + name);
                    if (!url.startsWith("https://")) throw new IllegalStateException("MANIFEST");
                    urls.put(name, url);
                    entries.add(new ModelInstaller.Entry(name, file.getLong("bytes"), file.getString("sha256")));
                }
                java.io.File root = "speaker".equals(pack)
                    ? new java.io.File(context.getFilesDir(), "speaker-models/" + manifest.getString("id"))
                    : "translation".equals(pack)
                    ? new java.io.File(context.getFilesDir(), "translation-models/" + manifest.getString("id"))
                    // The neural voices: read by com.translater.speech.NeuralVoices from the same folder.
                    : "voice".equals(pack)
                    ? new java.io.File(context.getFilesDir(), "voice-models/" + manifest.getString("id"))
                    : "sentence".equals(pack) || "listen".equals(pack)
                        ? new java.io.File(context.getFilesDir(), "recognition-models/" + manifest.getString("id"))
                        : RecognitionModel.root(context, manifest);
                long[] emitted = { 0 };
                ModelInstaller.install(root, entries,
                    (name, offset) -> open(urls.get(name), offset),
                    () -> token != generation.get(),
                    (done, total) -> {
                        long now = SystemClock.elapsedRealtime();
                        if (token != generation.get() || (done < total && now - emitted[0] < 500)) return;
                        emitted[0] = now;
                        emit(done, total);
                    });
                promise.resolve(true);
            } catch (IllegalStateException error) {
                if ("CANCELLED".equals(error.getMessage()) || token != generation.get()) promise.resolve(false);
                else promise.reject(code(error.getMessage()), "The speech files could not be installed.");
            } catch (IOException error) {
                // A cancel disconnects the socket, which surfaces here as an I/O failure.
                if (token != generation.get()) promise.resolve(false);
                else promise.reject("NETWORK", "The download stopped before it finished.");
            } catch (Exception error) {
                promise.reject("INSTALL", "The speech files could not be installed.");
            } finally {
                connection = null;
                running.set(false);
            }
        });
    }

    /** Cancelling keeps the partial file, so the next install resumes. */
    @ReactMethod public void cancel(Promise promise) {
        generation.incrementAndGet();
        HttpURLConnection active = connection;
        if (active != null) active.disconnect();
        promise.resolve(null);
    }

    private static String code(String message) {
        return "STORAGE".equals(message) || "CORRUPT".equals(message) || "MANIFEST".equals(message) ? message : "INSTALL";
    }

    /** Ask for a byte range when resuming; a 200 reply means the server restarted from zero. */
    private ModelInstaller.Download open(String url, long offset) throws IOException {
        HttpURLConnection opened = (HttpURLConnection) new URL(url).openConnection();
        opened.setConnectTimeout(20000);
        opened.setReadTimeout(60000);
        opened.setInstanceFollowRedirects(true);
        if (offset > 0) opened.setRequestProperty("Range", "bytes=" + offset + "-");
        connection = opened;
        int status = opened.getResponseCode();
        if (status == 416 && offset > 0) { opened.disconnect(); return open(url, 0); }
        if (status != 200 && !(status == 206 && offset > 0)) {
            opened.disconnect();
            throw new IOException("HTTP " + status);
        }
        return new ModelInstaller.Download(new FilterInputStream(opened.getInputStream()) {
            @Override public void close() throws IOException {
                try { super.close(); } finally { opened.disconnect(); }
            }
        }, status == 206 ? offset : 0);
    }

    private void emit(long done, long total) {
        if (!context.hasActiveReactInstance()) return;
        WritableMap value = Arguments.createMap();
        value.putDouble("done", done);
        value.putDouble("total", total);
        context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit("recognitionInstallProgress", value);
    }

    @ReactMethod public void addListener(String name) { }
    @ReactMethod public void removeListeners(double count) { }
    @Override public void invalidate() {
        generation.incrementAndGet();
        HttpURLConnection active = connection;
        if (active != null) active.disconnect();
        worker.shutdown();
        super.invalidate();
    }
}
