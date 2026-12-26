package com.translater.recognition;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.ToneGenerator;
import android.os.Build;
import android.os.SystemClock;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The microphone of the headphones being worn, open only while a reply is spoken. Listen's own capture goes on
 * throughout and stands in whenever this one has nothing (HeadsetQueue). On the S24 it too becomes the headphones'
 * microphone while the link is up, 0.11 s earlier, and has to be reopened afterwards (linkClosed, PhoneMicrophone).
 *
 * A tapped reply over Bluetooth starts on the phone's microphone, because the link takes 1.2 to 1.7 s, and beeps at once.
 * The link would cut that beep off, so it is opened after it. Then the wearer is heard over the phone's own voice, which
 * at the phone's microphone is about 15 dB louder than theirs (22/12/2026).
 *
 * Bluetooth: the microphone needs a call-type link, and music-quality playback stops while that link is up, so it is
 * open only as long as the reply is. The headphones then believe they are in a call. Android turns a tap
 * into hanging up that call: no media button arrives, the link just closes. So a link that closes while the headphones
 * stay connected is reported as closed by them, which the caller treats as a tap.
 *
 * Two recordings at once: the S24's audio policy (read 22/12/2026) allows one ordinary recording and one call-type
 * recording. This one must be of the other kind from Listen's, or Android would take Listen's away. Call capture was
 * silent on the S24 outside a call (docs/DEVICE_CEILING.md), so the phone is in communication mode while it records.
 *
 * Threading: begin(), take() and end() belong to the capture thread and never wait; everything slow runs in order on
 * one worker, so a reply cannot open the link while the last one is still closing it.
 */
final class HeadsetMicrophone implements AutoCloseable {
    interface Listener {
        /** "headphones": heard through them. "phone": they could not be used. "lost": they were disconnected. */
        void onSource(String source);
        void onClosedByHeadphones();
        /** The link this class opened is closed, or never opened. */
        void onReleased();
    }

    private static final String LOG = "TranslaterTiming";
    private static final String CLOSED = "closed by the headphones";
    private static final long LINK_MS = 5000;
    /** From recording starting to the first real sample. */
    private static final long SOUND_MS = 3000;
    /** Headphones that lose power may close the link first and disconnect a moment later. */
    private static final long GONE_MS = 400;
    private static final long CLOSE_MS = 1000;
    /** From leaving communication mode until the phone's routes have settled: 0.2 s on the S24. */
    private static final long SETTLED_MS = 500;
    /** Half a decibel a step below full: 40 played at 3% and went unheard. */
    private static final int TONE_VOLUME = 80;
    /** Bluetooth took 0.4 s to start playing on the S24, and releasing a tone sooner cuts it off. */
    private static final long TONE_KEPT_MS = 1200;

    /** The start delay above and the beep itself. */
    private static final long BEEP_MS = 700;

    private static final class Reply {
        final int mic;
        /** Told to speak already, while the phone's microphone hears it. */
        final boolean beeped;
        final HeadsetQueue queue = new HeadsetQueue();
        volatile boolean ending;
        Reply(int mic, boolean beeped) { this.mic = mic; this.beeped = beeped; }
    }

    private final AudioManager manager;
    private final int source;
    private final Listener listener;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile Reply current;
    /** When the last link closed, until linkClosed() has said so; 0 for none. */
    private volatile long unlinked;

    HeadsetMicrophone(Context context, int roomSource, Listener listener) {
        manager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        source = roomSource == MediaRecorder.AudioSource.VOICE_COMMUNICATION
            ? MediaRecorder.AudioSource.VOICE_RECOGNITION : MediaRecorder.AudioSource.VOICE_COMMUNICATION;
        this.listener = listener;
    }

    /** Whether a reply is using, or trying to use, the headphones. Any thread. */
    boolean active() { return current != null; }

    void begin(boolean tapped) {
        int mic = HeadsetMicPolicy.micFor(outputs());
        // The phone is already recording, so this beep means speak now.
        boolean beep = tapped && (mic == HeadsetMicPolicy.NONE || HeadsetMicPolicy.needsLink(mic));
        if (beep) worker.execute(() -> tone(AudioManager.STREAM_MUSIC, ToneGenerator.TONE_PROP_PROMPT));
        if (mic == HeadsetMicPolicy.NONE) return;
        Reply reply = new Reply(mic, beep);
        current = reply;
        worker.execute(() -> run(reply));
    }

    boolean take(float[] chunk, int count, boolean begin) {
        Reply reply = current;
        return reply != null && reply.queue.take(chunk, count, begin);
    }

    /** Whether the headphones' microphone is giving sound to the open reply. */
    boolean live() {
        Reply reply = current;
        return reply != null && reply.queue.live();
    }

    /** Whether a link has closed, and its routes settled, since this last said so. Capture thread. */
    boolean linkClosed() {
        long at = unlinked;
        // With the next link already carrying sound, its own end will say so.
        if (at == 0 || live() || SystemClock.elapsedRealtime() - at < SETTLED_MS) return false;
        unlinked = 0;
        return true;
    }

    /** closed runs once playback can use the headphones again, at once when they were not used. */
    void end(Runnable closed) {
        Reply reply = current;
        current = null;
        if (reply == null) { closed.run(); return; }
        reply.ending = true;
        worker.execute(closed);
    }

    private void run(Reply reply) {
        long beeping = SystemClock.elapsedRealtime() + (reply.beeped ? BEEP_MS : 0);
        while (!reply.ending && SystemClock.elapsedRealtime() < beeping) SystemClock.sleep(20);
        if (reply.ending) return;
        long began = SystemClock.elapsedRealtime();
        AudioRecord audio = null;
        String outcome = "ended before it opened";
        try {
            manager.setMode(AudioManager.MODE_IN_COMMUNICATION);
            boolean up = !HeadsetMicPolicy.needsLink(reply.mic) || openLink(reply);
            long linkMs = SystemClock.elapsedRealtime() - began;
            if (up && !reply.ending) {
                audio = record(reply.mic);
                outcome = listen(reply, audio, linkMs);
            } else if (!reply.ending) outcome = "no link";
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException error) {
            outcome = "failed, " + error.getClass().getSimpleName();
        } finally {
            // First: a line still playing in the call must not come out of the phone when the link goes.
            RoomActivity.callLink(false);
            reply.queue.close();
            if (audio != null) { try { audio.stop(); } catch (IllegalStateException ignored) { } audio.release(); }
            // Before the link is tidied up, which makes the headphones' own buttons ignored for a moment.
            boolean closedByThem = CLOSED.equals(outcome);
            if (closedByThem) explainClosed(reply);
            closeLink(reply);
            if (!closedByThem && !reply.ending) {
                tone(AudioManager.STREAM_MUSIC, ToneGenerator.TONE_PROP_BEEP2);
                listener.onSource("phone");
            }
        }
        // Durations and outcomes only, never words.
        android.util.Log.i(LOG, "reply headphone microphone type " + reply.mic + ": " + outcome + ", used "
            + reply.queue.used() * 1000 / ReplyHold.RATE + " ms, closed after " + (SystemClock.elapsedRealtime() - began) + " ms");
    }

    private boolean openLink(Reply reply) throws InterruptedException {
        if (Build.VERSION.SDK_INT < 31) return false;
        AudioDeviceInfo wanted = null;
        for (AudioDeviceInfo device : manager.getAvailableCommunicationDevices()) if (device.getType() == reply.mic) wanted = device;
        if (wanted == null || !manager.setCommunicationDevice(wanted)) return false;
        long deadline = SystemClock.elapsedRealtime() + LINK_MS;
        while (!reply.ending && !connected(reply.mic)) {
            if (SystemClock.elapsedRealtime() > deadline) return false;
            Thread.sleep(20);
        }
        return !reply.ending;
    }

    /** Whether the link is up (Android names a Bluetooth call device only once its link is on), or the plug is in. */
    private boolean connected(int mic) {
        if (!HeadsetMicPolicy.needsLink(mic)) return HeadsetMicPolicy.micFor(outputs()) == mic;
        AudioDeviceInfo device = Build.VERSION.SDK_INT < 31 ? null : manager.getCommunicationDevice();
        return device != null && device.getType() == mic;
    }

    private AudioRecord record(int mic) {
        int minimum = AudioRecord.getMinBufferSize(ReplyHold.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        AudioRecord audio = new AudioRecord.Builder().setAudioSource(source)
            .setBufferSizeInBytes(Math.max(minimum * 2, ReplyHold.RATE))
            .setAudioFormat(new AudioFormat.Builder().setSampleRate(ReplyHold.RATE).setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build()).build();
        try {
            for (AudioDeviceInfo device : manager.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
                if (device.getType() == mic) { audio.setPreferredDevice(device); break; }
            }
            audio.startRecording();
            return audio;
        } catch (RuntimeException error) { audio.release(); throw error; }
    }

    /** Feed the queue until the reply ends or the headphones stop; returns what happened. */
    private String listen(Reply reply, AudioRecord audio, long linkMs) throws InterruptedException {
        short[] block = new short[ReplyHold.RATE / 50];
        long opened = SystemClock.elapsedRealtime();
        long checked = 0;
        boolean ours = false;
        String heard = null;
        while (!reply.ending) {
            long now = SystemClock.elapsedRealtime();
            if (now - checked >= 100) {
                checked = now;
                if (!connected(reply.mic)) return CLOSED;
                // Android may record from the phone instead; that audio is already in the reply.
                AudioDeviceInfo route = audio.getRoutedDevice();
                ours = route != null && route.getType() == reply.mic;
            }
            if (heard == null && now - opened > SOUND_MS) return ours ? "only silence" : "recorded from another microphone";
            // Never blocking: a dropped link must not hold this thread.
            int count = audio.read(block, 0, block.length, AudioRecord.READ_NON_BLOCKING);
            if (count < 0) return "read failed";
            if (count == 0) { Thread.sleep(5); continue; }
            if (ours) reply.queue.push(block, count);
            if (heard == null && reply.queue.live()) {
                heard = "link " + linkMs + " ms, first sound " + (SystemClock.elapsedRealtime() - opened) + " ms later";
                if (!reply.beeped) tone(AudioManager.STREAM_VOICE_CALL, ToneGenerator.TONE_PROP_PROMPT);
                RoomActivity.callLink(HeadsetMicPolicy.needsLink(reply.mic));
                listener.onSource("headphones");
            }
        }
        return heard == null ? "ended before any sound" : heard;
    }

    /** The reply is still open and the link is not: a tap leaves the headphones connected, flat batteries do not. */
    private void explainClosed(Reply reply) {
        long until = SystemClock.elapsedRealtime() + GONE_MS;
        while (!reply.ending && SystemClock.elapsedRealtime() < until) SystemClock.sleep(20);
        if (reply.ending) return;
        if (HeadsetMicPolicy.micFor(outputs()) == reply.mic) listener.onClosedByHeadphones();
        else listener.onSource("lost");
    }

    /** One beep: speak now. Two: the headphones' microphone did not open and the phone hears you. Never without headphones. */
    private void tone(int stream, int kind) {
        try {
            if (!HeadsetMicPolicy.worn(outputs())) return;
            ToneGenerator tone = new ToneGenerator(stream, TONE_VOLUME);
            tone.startTone(kind, 200);
            // Its own thread, so neither recording nor closing waits for it.
            new Thread(() -> { SystemClock.sleep(TONE_KEPT_MS); tone.release(); }, "TranslaterTone").start();
        } catch (RuntimeException ignored) { }
    }

    private void closeLink(Reply reply) {
        try {
            if (HeadsetMicPolicy.needsLink(reply.mic) && Build.VERSION.SDK_INT >= 31) {
                manager.clearCommunicationDevice();
                long deadline = SystemClock.elapsedRealtime() + CLOSE_MS;
                while (connected(reply.mic) && SystemClock.elapsedRealtime() < deadline) SystemClock.sleep(20);
            }
        } catch (RuntimeException error) {
            android.util.Log.w(LOG, "reply headphone link did not close cleanly: " + error.getClass().getSimpleName());
        } finally { manager.setMode(AudioManager.MODE_NORMAL); }
        unlinked = SystemClock.elapsedRealtime();
        listener.onReleased();
    }

    private int[] outputs() {
        AudioDeviceInfo[] devices = manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
        int[] types = new int[devices.length];
        for (int index = 0; index < devices.length; index++) types[index] = devices[index].getType();
        return types;
    }

    /** A reply still open is ended and its link closed on the worker; nothing waits here. */
    @Override public void close() {
        end(() -> { });
        worker.shutdown();
    }
}
