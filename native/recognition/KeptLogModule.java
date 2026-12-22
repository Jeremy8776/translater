package com.translater.recognition;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.os.PowerManager;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Keeps the app's log on the phone while saving for replay testing is on, for weeks away from a computer.
 *
 * It reads the app's own lines back from Android's log rather than changing every place that writes one.
 * That needs no permission: an app may always read its own lines. The tags are the ones that carry
 * durations, counts and levels, never words, plus crashes. Nothing is uploaded and nothing expires.
 *
 * Invariants:
 * - One reader for the process, whatever React does to this module.
 * - The reader restarts when Android ends it, and picks up what was logged meanwhile. After the app was
 *   killed, the next launch does the same, and notes why Android says it ended.
 * - Failing to keep a line never reaches the conversation.
 */
public final class KeptLogModule extends ReactContextBaseJavaModule {
    private static final String[] TAGS = { "TranslaterTiming:V", "TranslaterAudio:V", "ReactNativeJS:V", "AndroidRuntime:E", "*:S" };
    private static final long AGAIN_MS = 10_000;
    private static Reader reader;
    private final ReactApplicationContext context;

    public KeptLogModule(ReactApplicationContext context) { super(context); this.context = context; }

    @Override public String getName() { return "KeptLog"; }

    /** Start or stop keeping the log. Files already kept stay either way. Resolves whether it is being kept. */
    @ReactMethod public void keep(boolean on, Promise promise) {
        File directory = context.getExternalFilesDir("kept-log");
        synchronized (KeptLogModule.class) {
            if (!on || directory == null) { if (reader != null) reader.end(); reader = null; }
            else if (reader == null) { reader = new Reader(context.getApplicationContext(), directory); reader.start(); }
            promise.resolve(reader != null);
        }
    }

    /** How much is saved and how much more fits, so the wearer can see it is working without a computer. */
    @ReactMethod public void usage(Promise promise) {
        File recordings = context.getExternalFilesDir("recordings");
        File[] files = recordings == null ? null : recordings.listFiles();
        long sound = 0, since = 0;
        if (files != null) for (File file : files) {
            if (!file.getName().endsWith(".wav")) continue;
            sound += file.length();
            if (since == 0 || file.lastModified() < since) since = file.lastModified();
        }
        WritableMap result = Arguments.createMap();
        result.putDouble("soundBytes", sound);
        result.putDouble("soundSeconds", SessionRecorder.seconds(sound));
        result.putDouble("roomSeconds", recordings == null ? 0 : SessionRecorder.seconds(Math.max(0, recordings.getUsableSpace() - SessionRecorder.RESERVE)));
        result.putDouble("since", since);
        promise.resolve(result);
    }

    private static final class Reader extends Thread {
        private final Context context;
        private final File directory;
        private volatile boolean running = true;
        private volatile Process process;

        Reader(Context context, File directory) { super("kept-log"); this.context = context; this.directory = directory; setDaemon(true); }

        void end() { running = false; Process open = process; if (open != null) open.destroy(); interrupt(); }

        @Override public void run() {
            boolean opened = false;
            while (running) {
                // Reopened each time, so a full or missing disk is tried again from the last line that was kept.
                try (KeptLogFile file = new KeptLogFile(directory)) {
                    if (!opened) { opening(file); opened = true; }
                    follow(file);
                } catch (IOException | RuntimeException error) {
                    android.util.Log.w("TranslaterTiming", "kept log interrupted: " + error.getClass().getSimpleName());
                } finally { Process open = process; if (open != null) open.destroy(); process = null; }
                try { if (running) Thread.sleep(AGAIN_MS); } catch (InterruptedException ended) { return; }
            }
        }

        private void follow(KeptLogFile file) throws IOException {
            List<String> command = new ArrayList<>(Arrays.asList("logcat", "-b", "main,crash", "-v", "epoch"));
            String from = file.resume(System.currentTimeMillis());
            if (from != null) { command.add("-T"); command.add(from); }
            command.addAll(Arrays.asList(TAGS));
            process = new ProcessBuilder(command).redirectErrorStream(true).start();
            try (BufferedReader lines = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                for (String line = lines.readLine(); running && line != null; line = lines.readLine()) file.offer(line);
            }
        }

        /** Which build, phone state and time zone the lines below belong to, and how the app ended since the last one. */
        private void opening(KeptLogFile file) throws IOException {
            long now = System.currentTimeMillis();
            if (Build.VERSION.SDK_INT >= 30) {
                ActivityManager manager = context.getSystemService(ActivityManager.class);
                List<ApplicationExitInfo> exits = manager.getHistoricalProcessExitReasons(context.getPackageName(), 0, 0);
                for (int index = exits.size() - 1; index >= 0; index--) {
                    ApplicationExitInfo exit = exits.get(index);
                    if (exit.getTimestamp() <= file.last()) continue;
                    file.note(now, String.format(Locale.ROOT, "app ended at %d.%03d, reason %d (%s), importance %d, memory %d MB", exit.getTimestamp() / 1000,
                        exit.getTimestamp() % 1000, exit.getReason(), exit.getDescription(), exit.getImportance(), exit.getPss() / 1024));
                }
            }
            String build = "unknown";
            try {
                PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
                build = info.versionName + " installed " + info.lastUpdateTime / 1000;
            } catch (android.content.pm.PackageManager.NameNotFoundException ignored) { }
            PowerManager power = context.getSystemService(PowerManager.class);
            file.note(now, "log opened, app " + build + ", Android " + Build.VERSION.SDK_INT + ", " + TimeZone.getDefault().getID()
                + ", free " + directory.getUsableSpace() / 1_000_000 + " MB, battery limits " + (power.isIgnoringBatteryOptimizations(context.getPackageName()) ? "off" : "on"));
        }
    }
}
