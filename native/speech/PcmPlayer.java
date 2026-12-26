package com.translater.speech;

import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioTrack;
import com.translater.recognition.EchoCanceller;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;

/**
 * Plays a synthesised 16-bit PCM WAV through AudioTrack and hands each 10 ms frame to the echo
 * canceller as it is written. MediaPlayer hides the samples; the canceller needs exactly what the
 * speaker plays so recognition can hear people over the phone's own voice.
 *
 * Invariants: done() is called at most once and never after stop(); stop() returns at once and the
 * playback thread releases the track; other WAV encodings return null so the caller can fall back.
 */
final class PcmPlayer {
    interface Done { void finished(boolean failed, String route); }

    /** Replaced only by the playback thread, when the line changes path. */
    private AudioTrack track;
    private int path = PlaybackPath.MUSIC;
    /** The frame the current track began at; its own positions count from there. */
    private int base;
    /** False for headphones: their audio never reaches the microphones, so it is not echo reference. */
    private final boolean reference;
    /** Sounds in the room without being echo reference (a Listen reply): still written to a replay recording. */
    private final boolean recorded;
    private volatile boolean stopped;
    /**
     * Which lines stop where they are and carry on from there while the wearer replies. ALL: they cannot speak and
     * listen at once. HEADPHONES: their microphone is open, so the link that carries it has silenced music playback;
     * lines for them go over that link (PlaybackPath), and what the phone says to the room goes on.
     */
    static final String ALL = PlaybackPath.ALL, HEADPHONES = PlaybackPath.HEADPHONES;
    /** Every line plays, at full level: what the room detector hears is this phone (src/services/roomYield.ts). */
    static final String OWN = "own";
    private static volatile String held = "";

    private PcmPlayer(AudioTrack track, boolean reference, boolean recorded) { this.track = track; this.reference = reference; this.recorded = recorded; }

    /** ALL, HEADPHONES, or anything else to let every line play; it covers lines that start meanwhile. Any thread. */
    static void hold(String value) { held = value; }

    /** Whether any line may be waiting for the wearer. */
    static boolean holding() { return ALL.equals(held) || HEADPHONES.equals(held); }

    private int wanted() { return PlaybackPath.choose(held, recorded, com.translater.recognition.RoomActivity.callLink()); }

    /** Null when the file is not 16-bit PCM mono or stereo. */
    static PcmPlayer start(File file, AudioDeviceInfo device, boolean reference, boolean recorded, Done done) throws IOException {
        WavPcm wav = WavPcm.parse(Files.readAllBytes(file.toPath()));
        if (wav == null) return null;
        // Replies follow each other as one speaker would; the engines' silence around each would stand between them.
        if (recorded) wav = wav.trimmed();
        AudioTrack track = track(wav, AudioAttributes.USAGE_MEDIA);
        if (device != null) track.setPreferredDevice(device);
        WavPcm line = wav;
        PcmPlayer player = new PcmPlayer(track, reference, recorded);
        new Thread(() -> player.run(line, done), "TranslaterPlayback").start();
        return player;
    }

    private static AudioTrack track(WavPcm wav, int usage) {
        int mask = wav.channels == 2 ? AudioFormat.CHANNEL_OUT_STEREO : AudioFormat.CHANNEL_OUT_MONO;
        int minimum = AudioTrack.getMinBufferSize(wav.rate, mask, AudioFormat.ENCODING_PCM_16BIT);
        return new AudioTrack.Builder()
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(usage)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(wav.rate).setChannelMask(mask).build())
            .setTransferMode(AudioTrack.MODE_STREAM)
            .setBufferSizeInBytes(Math.max(minimum, wav.rate / 10 * 2 * wav.channels))
            .build();
    }

    /** Stop promptly; the playback thread notices within one frame and releases the track. */
    void stop() { stopped = true; }

    private void run(WavPcm wav, Done done) {
        boolean failed = false;
        AudioDeviceInfo device = track.getPreferredDevice();
        String asked = device == null ? "no device" : describe(device);
        String route = null;
        String latest = null;
        int frames = wav.samples.length / wav.channels;
        try {
            track.play();
            long playing = System.currentTimeMillis();
            int step = wav.rate / 100;
            short[] mono = new short[step];
            android.media.AudioTimestamp stamp = new android.media.AudioTimestamp();
            for (int offset = 0; offset < frames && !stopped && !failed; offset += step) {
                if (wanted() != path) {
                    long waiting = System.currentTimeMillis();
                    int from = offset;
                    offset = follow(wav, device, offset);
                    // Neither the wait nor what is said again is playing time already spent.
                    playing += System.currentTimeMillis() - waiting + (from - offset) * 1000L / wav.rate;
                    if (stopped) break;
                }
                int count = Math.min(step, frames - offset);
                java.util.Arrays.fill(mono, (short) 0);
                for (int index = 0; index < count; index++) {
                    int sum = 0;
                    for (int channel = 0; channel < wav.channels; channel++) sum += wav.samples[(offset + index) * wav.channels + channel];
                    mono[index] = (short) (sum / wav.channels);
                }
                float gain = duck(count, wav.rate);
                // The reference is scaled like the output, so the canceller's model of the echo path stays valid.
                if (gain < 1f) for (int index = 0; index < count; index++) mono[index] = (short) (mono[index] * gain);
                if (reference || recorded) com.translater.recognition.RoomActivity.phoneSpeaks();
                if (reference) EchoCanceller.render(mono, wav.rate, presentNanos(stamp, offset, wav.rate));
                else if (recorded) EchoCanceller.record(mono, wav.rate, presentNanos(stamp, offset, wav.rate));
                failed = !write(wav.samples, offset * wav.channels, count * wav.channels);
                // Where Android is really playing, asked every 100 ms: it can move after the first frame, and can ignore the preference.
                if (offset / step % 10 == 0) {
                    String now = describe(track.getRoutedDevice());
                    if (now != null && !now.equals(latest)) { route = route == null ? now : route + " then " + now; latest = now; }
                }
            }
            if (!stopped && !failed) {
                track.stop(); // plays what is buffered, then stops
                // Wait for what is still unplayed, judged by the clock. On Bluetooth headphones the head position
                // stayed at 0 for every utterance (S24, 14 September 2026), so waiting for it held the speech queue
                // for a 3 s limit after each line. Writes already pace at real time, so audio length minus the time
                // since play() is what remains in the buffer and the output path.
                long began = System.currentTimeMillis();
                long remaining = Math.max(0, frames * 1000L / wav.rate - (began - playing));
                long deadline = began + Math.min(3000, remaining + DRAIN_MARGIN_MS);
                while (!stopped && (track.getPlaybackHeadPosition() & 0xffffffffL) < frames - base && System.currentTimeMillis() < deadline) {
                    if (reference || recorded) com.translater.recognition.RoomActivity.phoneSpeaks();
                    Thread.sleep(20);
                }
                android.util.Log.i("TranslaterTiming", "playback drain " + (System.currentTimeMillis() - began) + " ms, "
                    + remaining + " ms remaining by clock, head " + (track.getPlaybackHeadPosition() & 0xffffffffL) + " of " + frames);
            }
        } catch (RuntimeException | InterruptedException error) {
            failed = true;
        } finally {
            try { track.pause(); track.flush(); } catch (IllegalStateException ignored) { }
            track.release();
        }
        android.util.Log.i("TranslaterTiming", "playback ducked " + duckedFrames * 1000L / wav.rate + " ms of " + frames * 1000L / wav.rate + " ms");
        android.util.Log.i("TranslaterTiming", "playback route asked " + asked + ", used " + (route == null ? "unreported" : route) + (stopped ? ", stopped" : ""));
        if (!stopped) done.finished(failed, route);
    }

    /** Wait while this line may not play, then take the path it should. Returns the frame to go on from. */
    private int follow(WavPcm wav, AudioDeviceInfo device, int offset) throws InterruptedException {
        track.pause();
        while (!stopped) {
            int next = wanted();
            if (next == path) { track.play(); return offset; }
            if (next == PlaybackPath.WAIT) { Thread.sleep(10); continue; }
            AudioTrack other = open(wav, device, next);
            if (other == null) { Thread.sleep(250); continue; }
            android.util.Log.i("TranslaterTiming", "playback moved to " + (next == PlaybackPath.CALL ? "the call link" : "music"));
            track.flush();
            track.release();
            track = other;
            path = next;
            // What the old track had taken but not played is said again.
            base = Math.max(0, offset - 20 * (wav.rate / 100));
            return base;
        }
        return offset;
    }

    /** A playing track on this path, or null when a call-type one was not sent to the headphones: the line is private. */
    private AudioTrack open(WavPcm wav, AudioDeviceInfo device, int next) throws InterruptedException {
        boolean call = next == PlaybackPath.CALL;
        AudioTrack other = track(wav, call ? AudioAttributes.USAGE_VOICE_COMMUNICATION : AudioAttributes.USAGE_MEDIA);
        boolean kept = false;
        try {
            if (!call && device != null) other.setPreferredDevice(device);
            other.play();
            if (call) {
                // Silent until Android says where it went.
                other.setVolume(0f);
                other.write(new short[wav.rate / 10 * wav.channels], 0, wav.rate / 10 * wav.channels, AudioTrack.WRITE_NON_BLOCKING);
                AudioDeviceInfo routed = null;
                for (int tries = 0; tries < 30 && routed == null && !stopped; tries++) { Thread.sleep(10); routed = other.getRoutedDevice(); }
                if (routed == null || !PlaybackPath.inHeadphones(routed.getType())) {
                    android.util.Log.w("TranslaterTiming", "playback waits: the call link plays on " + describe(routed));
                    return null;
                }
                other.setVolume(1f);
            }
            kept = true;
            return other;
        } finally { if (!kept) other.release(); }
    }

    /**
     * Output level while someone in the room is talking. Pausing instead let playback stretch to 15 s
     * per utterance and queue wait grow to 18 s in a fixed-timing S24 trial; lowering the level makes
     * room for the speaker without adding delay.
     */
    static final float DUCKED_GAIN = 0.35f;
    private float gain = 1f;
    private long duckedFrames;

    /**
     * Set the level for the next frame from the voice detector; returns the gain applied. Headphones are
     * never ducked: they cannot mask the room for the microphone, and in a live S24 trial ducking lowered
     * the wearer's translation for nearly all of every utterance while the table kept talking.
     */
    private float duck(int frames, int rate) {
        float wanted = reference && !OWN.equals(held) && com.translater.recognition.RoomActivity.speaking() ? DUCKED_GAIN : 1f;
        if (wanted != gain) {
            gain = wanted;
            track.setVolume(gain);
        }
        if (gain < 1f) duckedFrames += frames;
        return gain;
    }

    /** Output latency allowed after the unplayed audio, before the utterance is treated as finished. */
    private static final long DRAIN_MARGIN_MS = 250;

    /** Assumed hardware output latency until the track reports a timestamp. */
    private static final long OUTPUT_LATENCY_GUESS_NANOS = 60_000_000L;

    /**
     * When frame `position` will leave the speaker, on the System.nanoTime clock. AudioTrack timestamps
     * give the presentation time of a played frame; before the first one exists (roughly the first
     * 100 ms of each utterance), the unplayed buffer plus a latency guess stands in.
     */
    private long presentNanos(android.media.AudioTimestamp stamp, long position, int rate) {
        if (track.getTimestamp(stamp) && stamp.framePosition > 0) {
            return stamp.nanoTime + (position - stamp.framePosition) * 1_000_000_000L / rate;
        }
        long unplayed = Math.max(0, position - (track.getPlaybackHeadPosition() & 0xffffffffL));
        return System.nanoTime() + unplayed * 1_000_000_000L / rate + OUTPUT_LATENCY_GUESS_NANOS;
    }

    /** Non-blocking writes, so stop() is never stuck behind a full buffer. */
    private boolean write(short[] samples, int offset, int length) throws InterruptedException {
        int written = 0;
        while (written < length && !stopped) {
            int result = track.write(samples, offset + written, length - written, AudioTrack.WRITE_NON_BLOCKING);
            if (result < 0) return false;
            written += result;
            if (result == 0) Thread.sleep(5);
        }
        return true;
    }

    private static String describe(AudioDeviceInfo device) {
        return device == null ? null : OutputRoutePolicy.describe(device.getType());
    }
}
