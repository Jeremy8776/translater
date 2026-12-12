package com.translater.speech;

import android.app.Activity;
import android.view.Window;
import android.view.WindowManager;
import com.facebook.react.bridge.LifecycleEventListener;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.UiThreadUtil;

/**
 * Holds the display on while a listening session runs.
 *
 * Without ListeningService holding the microphone, recognition is foreground-only: the display
 * timing out pauses the activity, which stops capture (SherpaRecognizerModule.onHostPause). Without this, a session ends at the first display timeout,
 * so listening through a film with long silences would stop a minute after it started.
 *
 * FLAG_KEEP_SCREEN_ON is deliberate rather than a PowerManager wake lock: it needs no permission,
 * it belongs to the activity window, and it cannot survive the process, so a crash or a forced
 * stop can never leave a lock held. A deliberate press of the power button still sleeps the phone,
 * which is the only way a wearer says they are finished without reaching for the app.
 *
 * Invariants: every call reports whether the flag is really set, read back off the window rather
 * than assumed, because a session whose display sleeps is a session that ends; and the wanted state
 * is remembered so a session outliving an activity recreation gets the flag back on the new window.
 */
public final class ScreenAwakeModule extends ReactContextBaseJavaModule implements LifecycleEventListener {
    private final ReactApplicationContext context;
    private volatile boolean wanted;

    public ScreenAwakeModule(ReactApplicationContext context) {
        super(context);
        this.context = context;
        context.addLifecycleEventListener(this);
    }

    @Override public String getName() { return "ScreenAwake"; }

    /**
     * Hold or release the display, resolving true when the window now matches what was asked.
     * Repeating the current value is a no-op, so callers need not track it.
     */
    @ReactMethod public void setAwake(boolean awake, Promise promise) {
        wanted = awake;
        UiThreadUtil.runOnUiThread(() -> promise.resolve(apply(awake)));
    }

    /** UI thread only. False when there is no window to flag, or the window refused it. */
    private boolean apply(boolean awake) {
        Activity activity = context.getCurrentActivity();
        Window window = activity == null ? null : activity.getWindow();
        if (window == null) return false;
        if (awake) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        boolean held = (window.getAttributes().flags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0;
        return held == awake;
    }

    // Pausing needs no release: the flag only acts on a visible window, and the session that wanted
    // it is stopped by the same pause. Resuming reapplies it in case the window is a new one.
    @Override public void onHostPause() { }
    @Override public void onHostResume() { if (wanted) UiThreadUtil.runOnUiThread(() -> apply(true)); }
    @Override public void onHostDestroy() { wanted = false; }

    @Override public void invalidate() {
        context.removeLifecycleEventListener(this);
        wanted = false;
        super.invalidate();
    }
}
