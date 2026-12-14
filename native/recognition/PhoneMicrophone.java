package com.translater.recognition;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MicrophoneInfo;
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
 */
final class PhoneMicrophone {
    static final int RATE = 16000;

    final AudioRecord audio;
    final int channels;
    private short[] interleaved = new short[0];
    private float[] second;

    private PhoneMicrophone(AudioRecord audio) { this.audio = audio; this.channels = audio.getChannelCount(); }

    /** Open and start the built-in microphone; throws when the phone refuses the source or layout. */
    static PhoneMicrophone open(Context context, int source, boolean stereo) {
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
        if (channels == 1) return audio.read(first, 0, first.length, AudioRecord.READ_BLOCKING);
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
     * the read's return time less its duration stands in.
     */
    static long captureNanos(AudioRecord capture, android.media.AudioTimestamp stamp, long position, int count) {
        if (capture != null && capture.getTimestamp(stamp, android.media.AudioTimestamp.TIMEBASE_MONOTONIC) == AudioRecord.SUCCESS) {
            return stamp.nanoTime + (position - stamp.framePosition) * 1_000_000_000L / RATE;
        }
        return System.nanoTime() - count * 1_000_000_000L / RATE;
    }
}
