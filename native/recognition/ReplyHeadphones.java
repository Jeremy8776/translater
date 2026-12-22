package com.translater.recognition;

import android.content.Context;
import android.os.SystemClock;

/**
 * What headphones add to a reply inside Listen: their microphone (HeadsetMicrophone) and their tap (TapControls).
 *
 * This only reports. JavaScript owns the reply button's state (src/services/replyControl.ts), so a tap and the button
 * on the screen cannot disagree about whether a reply is open. Actions sent: "tap" (start or finish), "finish"
 * (the headphones closed the link, which can only finish), and the microphone in use: "headphones", "phone" or "lost".
 */
final class ReplyHeadphones implements AutoCloseable {
    interface Listener { void onControl(String action); }

    private final MediaTap taps = new MediaTap();
    private final TapControls controls;
    private final HeadsetMicrophone microphone;

    /** Null when Android refuses the controls: replies then work from the screen with the phone's microphone. */
    static ReplyHeadphones open(Context context, int roomSource, Listener listener) {
        try { return new ReplyHeadphones(context, roomSource, listener); }
        catch (RuntimeException error) {
            android.util.Log.w("TranslaterTiming", "headphone controls unavailable: " + error.getClass().getSimpleName());
            return null;
        }
    }

    private ReplyHeadphones(Context context, int roomSource, Listener listener) {
        controls = new TapControls(context, taps, () -> listener.onControl("tap"));
        microphone = new HeadsetMicrophone(context, roomSource, new HeadsetMicrophone.Listener() {
            @Override public void onSource(String source) { listener.onControl(source); }
            @Override public void onClosedByHeadphones() {
                if (taps.accept(SystemClock.elapsedRealtime())) listener.onControl("finish");
            }
            @Override public void onReleased() { taps.settle(SystemClock.elapsedRealtime()); }
        });
    }

    boolean inUse() { return microphone.active(); }

    void begin() { controls.replying(true); microphone.begin(); }

    boolean take(float[] chunk, int count) { return microphone.take(chunk, count); }

    void end(Runnable closed) { controls.replying(false); microphone.end(closed); }

    @Override public void close() { controls.close(); microphone.close(); }
}
