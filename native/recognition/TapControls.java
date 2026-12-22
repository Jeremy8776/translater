package com.translater.recognition;

import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.KeyEvent;

/**
 * Receives headphone taps while Listen can hear a reply, with the screen on or off.
 *
 * Android gives media buttons to the app with a media session that played audio last. Listen may not have spoken yet,
 * so a short silence is played at the start and whenever headphones connect. If another app starts playing later it
 * gets the taps, until Listen speaks its next line. Nothing here pauses that app.
 *
 * The state shown is "paused" at rest and "playing" during a reply. Headphones that pause when taken out of the ear
 * then have nothing to pause at rest, and end a reply when they are taken out during one.
 *
 * Callbacks run on the main thread; close() may be called from any thread and no tap is reported after it.
 */
final class TapControls implements AutoCloseable {
    private static final String LOG = "TranslaterTiming";
    private final AudioManager manager;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final MediaSession session;
    private final AudioDeviceCallback devices;
    private volatile boolean closed;

    TapControls(Context context, MediaTap taps, Runnable onTap) {
        manager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        session = new MediaSession(context, "TranslaterReply");
        session.setCallback(new MediaSession.Callback() {
            @Override public boolean onMediaButtonEvent(Intent intent) {
                KeyEvent event = intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                if (event == null || !MediaTap.handles(event.getKeyCode())) return super.onMediaButtonEvent(intent);
                boolean tap = !closed && taps.pressed(event.getKeyCode(), event.getAction(), event.getRepeatCount(), SystemClock.elapsedRealtime());
                if (event.getAction() == KeyEvent.ACTION_DOWN) {
                    android.util.Log.i(LOG, "headphone button " + event.getKeyCode() + (tap ? "" : ", ignored"));
                }
                if (tap) onTap.run();
                return true;
            }
        }, main);
        replying(false);
        session.setActive(true);
        devices = new AudioDeviceCallback() {
            // Also called once with everything already connected.
            @Override public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
                int[] types = new int[added.length];
                for (int index = 0; index < added.length; index++) types[index] = added[index].isSink() ? added[index].getType() : 0;
                if (!closed && HeadsetMicPolicy.worn(types)) claimButtons();
            }
        };
        manager.registerAudioDeviceCallback(devices, main);
    }

    void replying(boolean value) {
        if (closed) return;
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE)
            .setState(value ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, 0, value ? 1f : 0f).build());
    }

    /** Play 0.3 s of silence, so Android counts this app as the last to have played. */
    private void claimButtons() {
        try {
            short[] silence = new short[ReplyHold.RATE * 3 / 10];
            AudioTrack track = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(ReplyHold.RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(silence.length * 2).build();
            main.postDelayed(track::release, 600);
            track.write(silence, 0, silence.length);
            track.play();
            android.util.Log.i(LOG, "headphone buttons asked for");
        } catch (RuntimeException error) {
            android.util.Log.w(LOG, "headphone buttons could not be asked for: " + error.getClass().getSimpleName());
        }
    }

    @Override public void close() {
        if (closed) return;
        closed = true;
        manager.unregisterAudioDeviceCallback(devices);
        session.setActive(false);
        session.release();
    }
}
