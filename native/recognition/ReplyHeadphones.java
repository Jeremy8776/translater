package com.translater.recognition;

import android.content.Context;
import android.os.SystemClock;

/**
 * What headphones add to a reply inside Listen: their microphone (HeadsetMicrophone) and their tap (TapControls).
 *
 * This only reports. JavaScript owns the reply button's state (src/services/replyControl.ts), so a tap and the button
 * on the screen cannot disagree about whether a reply is open. Actions sent: "tap" (start or finish), "finish"
 * (the headphones closed the link, which can only finish), and the microphone in use: "headphones", "phone" or "lost".
 *
 * A reply is known to be a tap's by the tap that came while none was open.
 */
final class ReplyHeadphones implements AutoCloseable {
    interface Listener { void onControl(String action); }

    private final MediaTap taps = new MediaTap();
    private final TapControls controls;
    private final HeadsetMicrophone microphone;
    private volatile boolean open;
    private volatile boolean tapped;

    /** Null when Android refuses the controls: replies then work from the screen with the phone's microphone. */
    static ReplyHeadphones open(Context context, int roomSource, Listener listener) {
        try { return new ReplyHeadphones(context, roomSource, listener); }
        catch (RuntimeException error) {
            android.util.Log.w("TranslaterTiming", "headphone controls unavailable: " + error.getClass().getSimpleName());
            return null;
        }
    }

    private ReplyHeadphones(Context context, int roomSource, Listener listener) {
        controls = new TapControls(context, taps, () -> {
            if (!open) tapped = true;
            listener.onControl("tap");
        });
        microphone = new HeadsetMicrophone(context, roomSource, new HeadsetMicrophone.Listener() {
            @Override public void onSource(String source) { listener.onControl(source); }
            @Override public void onClosedByHeadphones() {
                if (taps.accept(SystemClock.elapsedRealtime())) listener.onControl("finish");
            }
            @Override public void onReleased() { taps.settle(SystemClock.elapsedRealtime()); }
        });
    }

    boolean inUse() { return microphone.active(); }

    /** Returns whether a tap opened this reply, so that it stays open and is answered at each pause. */
    boolean begin() {
        open = true;
        boolean byTap = tapped;
        tapped = false;
        controls.replying(true);
        microphone.begin(byTap);
        return byTap;
    }

    /** Replace this chunk with what their microphone heard, when there is any; begin: it may take over from the phone now. */
    boolean take(float[] chunk, int count, boolean begin) { return microphone.take(chunk, count, begin); }

    /** Whether their microphone is giving sound. */
    boolean live() { return microphone.live(); }

    boolean linkClosed() { return microphone.linkClosed(); }

    void end(Runnable closed) { open = false; controls.replying(false); microphone.end(closed); }

    @Override public void close() { controls.close(); microphone.close(); }
}
