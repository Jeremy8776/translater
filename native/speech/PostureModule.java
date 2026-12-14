package com.translater.speech;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.modules.core.DeviceEventManagerModule;

/**
 * Reports how far the screen is tilted from lying flat, so Face to face can tell a phone on the table
 * from one held up to read. Only the angle is reported, a few times a second; whether that means flat
 * or held is decided in src/services/posture.ts, where it is tested.
 *
 * Invariants: the sensor is registered only between start() and stop(), never while the app is idle,
 * and a phone face down reads as flat like one face up (the angle ignores which side faces the ground).
 */
public final class PostureModule extends ReactContextBaseJavaModule implements SensorEventListener {
    private static final long REPORT_EVERY_NS = 250_000_000L;
    private final ReactApplicationContext context;
    private SensorManager sensors;
    private long lastReport;

    public PostureModule(ReactApplicationContext context) {
        super(context);
        this.context = context;
    }

    @Override public String getName() { return "Posture"; }

    @ReactMethod public void start() {
        stop();
        sensors = (SensorManager) context.getSystemService(Context.SENSOR_SERVICE);
        if (sensors == null) return;
        Sensor gravity = sensors.getDefaultSensor(Sensor.TYPE_GRAVITY);
        if (gravity == null) gravity = sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        if (gravity == null) { sensors = null; return; }
        lastReport = 0;
        sensors.registerListener(this, gravity, SensorManager.SENSOR_DELAY_UI);
    }

    @ReactMethod public void stop() {
        if (sensors != null) sensors.unregisterListener(this);
        sensors = null;
    }

    // Required by NativeEventEmitter; the listener count is not needed.
    @ReactMethod public void addListener(String eventName) { }
    @ReactMethod public void removeListeners(double count) { }

    @Override public void onSensorChanged(SensorEvent event) {
        if (event.timestamp - lastReport < REPORT_EVERY_NS) return;
        double x = event.values[0], y = event.values[1], z = event.values[2];
        double norm = Math.sqrt(x * x + y * y + z * z);
        if (norm < 1e-3) return;
        lastReport = event.timestamp;
        double tilt = Math.toDegrees(Math.acos(Math.min(1.0, Math.abs(z) / norm)));
        if (!context.hasActiveReactInstance()) return;
        context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit("postureTilt", tilt);
    }

    @Override public void onAccuracyChanged(Sensor sensor, int accuracy) { }

    @Override public void invalidate() {
        stop();
        super.invalidate();
    }
}
