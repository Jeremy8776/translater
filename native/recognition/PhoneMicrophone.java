package com.translater.recognition;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.MicrophoneInfo;
import android.media.audiofx.AcousticEchoCanceler;
import android.os.SystemClock;
import android.util.Pair;

/**
 * The phone's built-in microphone for recognition, mono or stereo, at 16 kHz.
 *
 * Recognition, gain and the echo canceller always run on the first channel, so a stereo capture behaves
 * like today's mono one. The second channel is kept only for the replay recording, where a desktop
 * bench tests a beam null toward the phone's own speaker (docs/S24_RECORDING_PLAN.md). Whether the two
 * channels are really two microphones is a per-device fact the recording and describe() show; many
 * phones report stereo and duplicate one microphone.
 *
 * Invariants: Bluetooth stays an output peripheral, so capture is pinned to TYPE_BUILTIN_MIC; read()
 * returns frames, not samples, so positions and timestamps stay in frames for both layouts.
 *
 * A headphone call link takes this recording over on the S24 (22/12/2026): while it is up both recordings are the
 * headphones' microphone, and afterwards Android puts the phone's back on another path ("rec-main-mic" for
 * "vr-main-mic"), 28 dB quieter, until the recording is opened again. So the capture loop calls reopen() after each link.
 */
final class PhoneMicrophone {
    static final int RATE = 16000;

    final AudioRecord audio;
    final int channels;
    private short[] interleaved = new short[0];
    private float[] second;
    /** The platform's own, for the "echo" setting; null otherwise. */
    private AcousticEchoCanceler canceller;
    /** Frames read so far, the position AudioRecord's timestamps count in. */
    private long frames;

    private PhoneMicrophone(AudioRecord audio) { this.audio = audio; this.channels = audio.getChannelCount(); }

    /**
     * call uses the telephony path vendors process (multi-mic, level, noise, echo); speech is unprocessed.
     * stereo, raw-stereo and video-stereo record two channels for the replay bench; recognition still uses the first.
     */
    static int source(String processing) {
        if ("call".equals(processing)) return MediaRecorder.AudioSource.VOICE_COMMUNICATION;
        if ("standard".equals(processing) || "stereo".equals(processing)) return MediaRecorder.AudioSource.MIC;
        if ("raw-stereo".equals(processing)) return MediaRecorder.AudioSource.UNPROCESSED;
        if ("video-stereo".equals(processing)) return MediaRecorder.AudioSource.CAMCORDER;
        return MediaRecorder.AudioSource.VOICE_RECOGNITION;
    }

    /** Open the built-in microphone for this setting; throws when the phone refuses the source or layout. */
    static PhoneMicrophone open(Context context, String processing) {
        PhoneMicrophone microphone = open(context, source(processing), processing.endsWith("stereo"));
        // The phone's own spoken translations masked and re-entered recognition at 50 cm;
        // the platform canceller uses the device playback reference where the vendor supports it.
        if ("echo".equals(processing) && AcousticEchoCanceler.isAvailable()) {
            microphone.canceller = AcousticEchoCanceler.create(microphone.audio.getAudioSessionId());
            if (microphone.canceller != null) microphone.canceller.setEnabled(true);
        }
        return microphone;
    }

    /** Close this one and open it afresh, trying again for a moment: Listen must outlive a phone still changing routes. */
    PhoneMicrophone reopen(Context context, String processing) {
        close();
        for (int left = 3; ; left--) {
            try { return open(context, processing); }
            catch (RuntimeException error) { if (left == 0) throw error; }
            SystemClock.sleep(100);
        }
    }

    boolean echoCancelled() { return canceller != null && canceller.getEnabled(); }

    /** Safe to call twice. */
    void close() {
        if (canceller != null) canceller.release();
        canceller = null;
        audio.release();
    }

    private static PhoneMicrophone open(Context context, int source, boolean stereo) {
        int mask = stereo ? AudioFormat.CHANNEL_IN_STEREO : AudioFormat.CHANNEL_IN_MONO;
        int minimum = AudioRecord.getMinBufferSize(RATE, mask, AudioFormat.ENCODING_PCM_16BIT);
        if (minimum <= 0) throw new IllegalStateException();
        AudioRecord audio = new AudioRecord.Builder().setAudioSource(source)
            .setBufferSizeInBytes(Math.max(minimum * 4, 32000 * (stereo ? 2 : 1)))
            .setAudioFormat(new AudioFormat.Builder().setSampleRate(RATE).setChannelMask(mask)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build()).build();
        try {
            AudioManager manager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            AudioDeviceInfo phone = null;
            for (AudioDeviceInfo device : manager.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
                if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_MIC) { phone = device; break; }
            }
            if (phone == null || !audio.setPreferredDevice(phone)) throw new IllegalStateException();
            audio.startRecording();
            if (audio.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IllegalStateException();
            return new PhoneMicrophone(audio);
        } catch (RuntimeException error) { audio.release(); throw error; }
    }

    /**
     * Blocking read of up to first.length frames. The first channel lands in first; with stereo the
     * second is kept for second(). Returns the frame count, or the AudioRecord error when negative.
     */
    int read(short[] first) {
        int count = channels == 1 ? audio.read(first, 0, first.length, AudioRecord.READ_BLOCKING) : readInterleaved(first);
        if (count > 0) frames += count;
        return count;
    }

    private int readInterleaved(short[] first) {
        if (interleaved.length != first.length * channels) interleaved = new short[first.length * channels];
        int samples = audio.read(interleaved, 0, interleaved.length, AudioRecord.READ_BLOCKING);
        if (samples <= 0) return samples;
        int frames = samples / channels;
        second = new float[frames];
        for (int index = 0; index < frames; index++) {
            first[index] = interleaved[index * channels];
            second[index] = interleaved[index * channels + 1] / 32768.0f;
        }
        return frames;
    }

    /** The second channel of the last read, or null for a mono capture. */
    float[] second() { return channels > 1 ? second : null; }

    /** Channel count and the active microphones with their channel mapping, for the recording's events file. */
    String describe() {
        StringBuilder text = new StringBuilder("channels ").append(channels);
        try {
            for (MicrophoneInfo mic : audio.getActiveMicrophones()) {
                text.append("; ").append(mic.getDescription()).append(" at ").append(mic.getPosition().x)
                    .append(',').append(mic.getPosition().y).append(',').append(mic.getPosition().z);
                for (Pair<Integer, Integer> channel : mic.getChannelMapping()) {
                    text.append(", channel ").append(channel.first).append(' ')
                        .append(channel.second == MicrophoneInfo.CHANNEL_MAPPING_DIRECT ? "direct" : "processed");
                }
            }
        } catch (java.io.IOException | RuntimeException error) { text.append("; microphones unreported"); }
        return text.toString();
    }

    /**
     * When the first frame of this read was recorded, on the System.nanoTime clock the playback
     * reference uses. AudioRecord timestamps give it exactly; without one (test input, or no stamp yet),
     * the read's return time less its duration stands in. microphone is null for test input.
     */
    static long captureNanos(PhoneMicrophone microphone, android.media.AudioTimestamp stamp, int count) {
        if (microphone != null && microphone.audio.getTimestamp(stamp, android.media.AudioTimestamp.TIMEBASE_MONOTONIC) == AudioRecord.SUCCESS) {
            return stamp.nanoTime + (microphone.frames - count - stamp.framePosition) * 1_000_000_000L / RATE;
        }
        return System.nanoTime() - count * 1_000_000_000L / RATE;
    }
}
