package com.translater.recognition;

import android.content.Context;
import android.os.Debug;
import android.os.PowerManager;
import android.os.SystemClock;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.WritableMap;

/** Content-free measurements; process memory is deliberately not called recognizer memory. */
public final class RecognitionMetrics {
    private final Context context;
    private final long started = SystemClock.elapsedRealtime();
    private long samples = 0;
    private long computeNanos = 0;
    private long firstPartialMs = -1;
    private int peakProcessPssKb = 0;
    private int processPssKb = 0;
    private int thermal = -1;
    private final double loadMs;
    private final double verificationMs;

    public RecognitionMetrics(Context context, double loadMs, double verificationMs) {
        this.context = context;
        this.loadMs = loadMs;
        this.verificationMs = verificationMs;
    }

    /** Count actual accepted samples and recognizer work, excluding blocking microphone reads. */
    public void record(int count, long nanos, boolean hasText) {
        samples += count;
        computeNanos += nanos;
        if (firstPartialMs < 0 && hasText) firstPartialMs = SystemClock.elapsedRealtime() - started;
    }

    /** Sample no more than once per report; PSS collection is too expensive for each audio frame. */
    public WritableMap snapshot() {
        Debug.MemoryInfo memory = new Debug.MemoryInfo();
        Debug.getMemoryInfo(memory);
        processPssKb = memory.getTotalPss();
        peakProcessPssKb = Math.max(peakProcessPssKb, processPssKb);
        WritableMap result = Arguments.createMap();
        result.putDouble("audioSeconds", samples / 16000.0);
        result.putDouble("elapsedSeconds", (SystemClock.elapsedRealtime() - started) / 1000.0);
        if (samples == 0) result.putNull("realTimeFactor");
        else result.putDouble("realTimeFactor", computeNanos / 1e9 / (samples / 16000.0));
        if (firstPartialMs < 0) result.putNull("firstPartialSinceCaptureMs");
        else result.putDouble("firstPartialSinceCaptureMs", firstPartialMs);
        result.putDouble("peakProcessPssMb", peakProcessPssKb / 1024.0);
        result.putDouble("loadMs", loadMs);
        result.putDouble("verificationMs", verificationMs);
        PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        if (android.os.Build.VERSION.SDK_INT >= 29 && power != null) {
            thermal = power.getCurrentThermalStatus();
            result.putInt("thermalStatus", thermal);
        } else result.putNull("thermalStatus");
        return result;
    }

    /** The values of the last snapshot, for the endurance log; nothing is sampled again. */
    public int pssMb() { return processPssKb / 1024; }
    public int peakPssMb() { return peakProcessPssKb / 1024; }
    /** PowerManager's thermal status, or -1 before the first snapshot and where the phone does not report it. */
    public int thermal() { return thermal; }

    /** Battery charge as a percentage, or -1 when the phone does not say. */
    public int battery() {
        android.os.BatteryManager battery = (android.os.BatteryManager) context.getSystemService(Context.BATTERY_SERVICE);
        if (battery == null) return -1;
        int percent = battery.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY);
        return percent < 0 || percent > 100 ? -1 : percent;
    }
}
