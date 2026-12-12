package com.translater.recognition;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Keeps a conversation's microphone open while the app is not in front.
 *
 * Android silences an app's microphone when it leaves the foreground unless a foreground service of
 * type microphone is running, and it only grants that if the service started while the app was
 * visible. So the recogniser starts this from Start, before any model loads, and ends it when the
 * run ends. The service does no audio work: capture, recognition and their lifetime stay in
 * SherpaRecognizerModule. This class only holds the right to keep listening, a CPU wake lock so
 * the screen can be off, and the notification that says the microphone is on.
 *
 * Invariants:
 * - active() is true only between a start the system accepted and the end of that run. If the
 *   system refuses the promotion (an old manifest, a missing permission), active() goes false and
 *   the recogniser falls back to stopping when the app is paused, as it always did.
 * - startForeground is called in onCreate, not onStartCommand, so a Stop that lands straight
 *   after Start cannot leave the service created but never promoted, which Android treats as a crash.
 * - The notification's Stop never stops capture itself. It asks the recogniser, which tells
 *   JavaScript, so the screen, the session and the microphone end together.
 */
public final class ListeningService extends Service {
    static final String ACTION_STOP = "com.translater.recognition.STOP_LISTENING";
    private static final String CHANNEL = "listening";
    private static final int NOTIFICATION = 4101;
    private static volatile boolean active;
    private static volatile Runnable stopRequest;
    private PowerManager.WakeLock wakeLock;

    /** Call while the app is visible. False when the system has no such service to start. */
    static boolean begin(Context context, Runnable onStopRequested) {
        Intent intent = new Intent(context, ListeningService.class);
        try {
            ComponentName started = Build.VERSION.SDK_INT >= 26 ? context.startForegroundService(intent) : context.startService(intent);
            active = started != null;
        } catch (RuntimeException error) { active = false; }
        android.util.Log.i("TranslaterTiming", active ? "background listening asked for" : "background listening unavailable on this build");
        stopRequest = active ? onStopRequested : null;
        return active;
    }

    static void end(Context context) {
        active = false;
        stopRequest = null;
        try { context.stopService(new Intent(context, ListeningService.class)); } catch (RuntimeException ignored) { }
    }

    /** Whether capture may continue while the app is not in front. */
    static boolean active() { return active; }

    @Override public void onCreate() {
        super.onCreate();
        try {
            if (Build.VERSION.SDK_INT >= 30) startForeground(NOTIFICATION, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            else startForeground(NOTIFICATION, notification());
        } catch (RuntimeException error) {
            // Refused: capture stays foreground-only, and the recogniser stops at the next pause.
            android.util.Log.w("TranslaterAudio", "Background listening refused; listening stops when the app is not in front");
            active = false;
            stopSelf();
            return;
        }
        // The microphone keeps recording with the screen off only while the CPU is awake.
        PowerManager power = (PowerManager) getSystemService(Context.POWER_SERVICE);
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Translater:listening");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire();
        android.util.Log.i("TranslaterTiming", "background listening on: microphone service running, CPU held awake");
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            Runnable request = stopRequest;
            if (request != null) request.run(); else stopSelf();
        }
        // Never restarted by the system: a microphone must not reopen without someone pressing Start.
        return START_NOT_STICKY;
    }

    @Override public void onDestroy() {
        active = false;
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        android.util.Log.i("TranslaterTiming", "background listening off");
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    private Notification notification() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "Listening", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("Shown while the microphone is on for a conversation.");
            getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, ListeningService.class).setAction(ACTION_STOP), flags);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        builder.setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Translater is listening")
            .setContentText("The microphone stays on while the screen is off.")
            .setOngoing(true)
            .addAction(new Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_pause), "Stop", stop).build());
        if (open != null) builder.setContentIntent(PendingIntent.getActivity(this, 0, open, flags));
        return builder.build();
    }
}
