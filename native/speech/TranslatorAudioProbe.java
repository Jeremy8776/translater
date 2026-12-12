package com.translater.speech;

import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.MicrophoneInfo;
import android.media.audiofx.AcousticEchoCanceler;
import android.os.SystemClock;
import android.os.Build;
import android.util.Pair;
import com.facebook.react.bridge.*;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import java.util.List;

/** Bounded PCM capture for hardware evidence. Audio is never stored or sent to JavaScript. */
public final class TranslatorAudioProbe extends ReactContextBaseJavaModule implements LifecycleEventListener {
    private final ReactApplicationContext context;
    private final AudioManager manager;
    private volatile int generation = 0;
    private AudioRecord recorder;
    /**
     * Held for the life of a capture so the platform effect stays attached. Echo control
     * is the difference between hearing the room while we speak and going deaf, so whether
     * it actually engages on this device is evidence, not an implementation detail.
     */
    private AcousticEchoCanceler canceller;
    private volatile boolean cancellerEnabled;

    public TranslatorAudioProbe(ReactApplicationContext context) {
        super(context);
        this.context = context;
        manager = (AudioManager) context.getSystemService(android.content.Context.AUDIO_SERVICE);
        context.addLifecycleEventListener(this);
    }
    @Override public String getName() { return "TranslatorAudioProbe"; }

    /** Expose selectable endpoints without implying access to individual ANC microphones. */
    @ReactMethod public void inventory(Promise promise) {
        try {
            WritableMap result = Arguments.createMap();
            WritableArray inputs = Arguments.createArray();
            for (AudioDeviceInfo device : manager.getDevices(AudioManager.GET_DEVICES_INPUTS)) inputs.pushMap(deviceInfo(device));
            result.putArray("inputs", inputs);
            WritableArray outputs = Arguments.createArray();
            for (AudioDeviceInfo device : manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) outputs.pushMap(deviceInfo(device));
            result.putArray("outputs", outputs);
            result.putBoolean("echoCancelerAvailable", AcousticEchoCanceler.isAvailable());
            result.putBoolean("unprocessed", unprocessedSupported());
            promise.resolve(result);
        } catch (Exception error) { promise.reject("AUDIO_INVENTORY", "Could not inspect audio devices. Reconnect the earbuds and retry."); }
    }

    private boolean unprocessedSupported() {
        return "true".equals(manager.getProperty(AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED));
    }

    /** Capture stays on a worker; rejected routing preferences are surfaced, never silently presented as active. */
    @ReactMethod public synchronized void start(int deviceId, String processing, Promise promise) {
        startFormat(deviceId, processing, 16000, 1, promise);
    }

    /** Explicit format experiment; the existing recognition pipeline remains 16 kHz mono. */
    @ReactMethod public synchronized void startFormat(int deviceId, String processing, int rate, int channels, Promise promise) {
        stopCapture();
        final int token = generation;
        AudioRecord candidate = null;
        try {
            if ((rate != 16000 && rate != 32000 && rate != 48000) || (channels != 1 && channels != 2)) throw new IllegalArgumentException();
            int source;
            if ("unprocessed".equals(processing)) {
                if (!unprocessedSupported()) throw new IllegalStateException();
                source = MediaRecorder.AudioSource.UNPROCESSED;
            } else if ("speech".equals(processing)) source = MediaRecorder.AudioSource.VOICE_RECOGNITION;
            else if ("standard".equals(processing)) source = MediaRecorder.AudioSource.MIC;
            else throw new IllegalArgumentException();
            int channelMask = channels == 2 ? AudioFormat.CHANNEL_IN_STEREO : AudioFormat.CHANNEL_IN_MONO;
            int minimum = AudioRecord.getMinBufferSize(rate, channelMask, AudioFormat.ENCODING_PCM_16BIT);
            if (minimum <= 0) throw new IllegalStateException();
            candidate = new AudioRecord.Builder().setAudioSource(source).setBufferSizeInBytes(Math.max(minimum * 2, 6400))
                .setAudioFormat(new AudioFormat.Builder().setSampleRate(rate).setChannelMask(channelMask)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build()).build();
            if (candidate.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException();
            if (deviceId != 0) {
                AudioDeviceInfo preferred = null;
                for (AudioDeviceInfo device : manager.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
                    if (device.getId() == deviceId) preferred = device;
                }
                if (preferred == null || !candidate.setPreferredDevice(preferred)) throw new IllegalStateException();
            }
            attachEchoCanceller(candidate);
            candidate.startRecording();
            if (candidate.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IllegalStateException();
            recorder = candidate;
            final AudioRecord capture = candidate;
            new Thread(() -> read(capture, token, deviceId, rate, channels), "translator-audio-probe").start();
            promise.resolve(null);
        } catch (Exception error) {
            if (candidate != null) candidate.release();
            recorder = null;
            promise.reject("AUDIO_START", "Could not open that microphone and format. Try mono or another input.");
        }
    }

    /**
     * Attach platform echo cancellation to this capture session.
     *
     * Availability is a device-wide answer; enabling it on the actual session is the one
     * that matters, and the two can differ. Vendors commonly tie the effect to the voice
     * communication source, so a failure here is a finding about this device rather than
     * a fault, and it is reported instead of thrown.
     */
    private void attachEchoCanceller(AudioRecord capture) {
        cancellerEnabled = false;
        releaseCanceller();
        if (!AcousticEchoCanceler.isAvailable()) return;
        try {
            canceller = AcousticEchoCanceler.create(capture.getAudioSessionId());
            if (canceller == null) return;
            cancellerEnabled = canceller.setEnabled(true) == AcousticEchoCanceler.SUCCESS && canceller.getEnabled();
        } catch (Exception error) {
            releaseCanceller();
        }
    }

    private void releaseCanceller() {
        if (canceller != null) { try { canceller.release(); } catch (Exception ignored) { } canceller = null; }
    }

    /** Measure live levels only; dispose each frame immediately and finish after thirty seconds. */
    private void read(AudioRecord capture, int token, int requestedId, int requestedRate, int requestedChannels) {
        int channels = capture.getChannelCount();
        short[] samples = new short[capture.getSampleRate() / 10 * channels];
        long start = SystemClock.elapsedRealtime();
        long lastReport = start;
        long frames = 0;
        AudioChannelMetrics window = new AudioChannelMetrics(channels);
        try {
            while (token == generation && SystemClock.elapsedRealtime() - start < 30000) {
                int length = capture.read(samples, 0, samples.length, AudioRecord.READ_BLOCKING);
                if (length <= 0) throw new IllegalStateException();
                frames += length / channels;
                window.accept(samples, length);
                long now = SystemClock.elapsedRealtime();
                if (now - lastReport < 250) continue;
                WritableMap result = snapshot(capture, requestedId);
                result.putDouble("db", window.db());
                result.putDouble("clipping", window.clipping());
                WritableArray channelLevels = Arguments.createArray();
                for (int channel = 0; channel < channels; channel++) channelLevels.pushDouble(window.db(channel));
                result.putArray("channelLevels", channelLevels);
                Double correlation = window.correlation();
                if (correlation == null) result.putNull("channelCorrelation");
                else result.putDouble("channelCorrelation", correlation);
                result.putInt("requestedRate", requestedRate);
                result.putInt("requestedChannels", requestedChannels);
                result.putDouble("seconds", (now - start) / 1000.0);
                result.putDouble("frames", frames);
                if (token == generation) emit("audioProbeLevel", result);
                window = new AudioChannelMetrics(channels); lastReport = now;
            }
        } catch (Exception error) {
            if (token == generation) {
                WritableMap result = Arguments.createMap();
                result.putString("error", "Audio capture stopped unexpectedly. Check the selected microphone.");
                emit("audioProbeError", result);
            }
        } finally {
            synchronized (this) {
                if (recorder == capture) recorder = null;
                try { capture.stop(); } catch (Exception ignored) { }
                capture.release();
                if (token == generation) emit("audioProbeStopped", Arguments.createMap());
            }
        }
    }

    /** Active mapping describes this recording, not every internal microphone in the headset. */
    private WritableMap snapshot(AudioRecord capture, int requestedId) {
        WritableMap result = Arguments.createMap();
        AudioDeviceInfo routed = capture.getRoutedDevice();
        result.putMap("route", routed == null ? null : deviceInfo(routed));
        result.putBoolean("routeMatched", routed != null && (requestedId == 0 || routed.getId() == requestedId));
        // Whether the effect engaged on this session, which can differ from availability.
        result.putBoolean("echoCancellerEnabled", cancellerEnabled);
        result.putInt("sampleRate", capture.getSampleRate());
        result.putInt("channels", capture.getChannelCount());
        WritableArray microphones = Arguments.createArray();
        try {
            if (Build.VERSION.SDK_INT < 28) throw new IllegalStateException();
            List<MicrophoneInfo> active = capture.getActiveMicrophones();
            for (MicrophoneInfo mic : active) {
                WritableMap item = Arguments.createMap();
                item.putString("name", mic.getDescription());
                WritableArray mapping = Arguments.createArray();
                for (Pair<Integer, Integer> channel : mic.getChannelMapping()) {
                    mapping.pushString("Channel " + channel.first + ": " + (channel.second == MicrophoneInfo.CHANNEL_MAPPING_DIRECT ? "direct" : channel.second == MicrophoneInfo.CHANNEL_MAPPING_PROCESSED ? "processed" : "unused"));
                }
                item.putArray("mapping", mapping);
                microphones.pushMap(item);
            }
            result.putBoolean("mappingAvailable", !active.isEmpty());
        } catch (Exception error) { result.putBoolean("mappingAvailable", false); }
        result.putArray("microphones", microphones);
        return result;
    }

    private WritableMap deviceInfo(AudioDeviceInfo device) {
        WritableMap result = Arguments.createMap();
        result.putInt("id", device.getId());
        result.putInt("type", device.getType());
        result.putString("name", device.getProductName().toString());
        WritableArray rates = Arguments.createArray();
        for (int value : device.getSampleRates()) rates.pushInt(value);
        result.putArray("sampleRates", rates);
        WritableArray channels = Arguments.createArray();
        for (int value : device.getChannelCounts()) channels.pushInt(value);
        result.putArray("channelCounts", channels);
        return result;
    }
    private void emit(String name, WritableMap data) {
        if (context.hasActiveReactInstance()) context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit(name, data);
    }
    /** Invalidate callbacks before stopping; the reader owns final release. */
    private synchronized void stopCapture() {
        generation++;
        releaseCanceller();
        cancellerEnabled = false;
        if (recorder != null) {
            try { recorder.stop(); } catch (Exception ignored) { }
            recorder = null;
        }
    }
    @ReactMethod public void stop(Promise promise) { stopCapture(); promise.resolve(null); }
    @ReactMethod public void addListener(String name) { }
    @ReactMethod public void removeListeners(double count) { }
    @Override public void onHostPause() { stopCapture(); }
    @Override public void onHostDestroy() { stopCapture(); }
    @Override public void onHostResume() { }
    @Override public void invalidate() { stopCapture(); context.removeLifecycleEventListener(this); super.invalidate(); }
}
