package com.translater.speech;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import java.util.ArrayList;

/**
 * Listening survives silence for a configured window rather than for however long the
 * platform recognizer happens to allow.
 *
 * Android's silence extras are documented as hints, and Google's recognizer caps them far
 * below a conversational pause, so a speaker who stops to think is treated as finished
 * after a few seconds. The extras are still supplied, because some services honour them,
 * but the real behaviour is enforced here: a speech timeout inside the budget quietly
 * starts a new recognizer instead of ending the turn, and only an exhausted budget is
 * reported, as a completion rather than a fault.
 */
public final class TranslatorSpeechModule extends ReactContextBaseJavaModule {

    private static final long MIN_WINDOW_MS = 1000;
    private static final long MAX_WINDOW_MS = 600000;
    /** A restart producing nothing this quickly indicates a fault, not a pause. */
    private static final long FAST_FAILURE_MS = 400;
    private static final int MAX_FAST_FAILURES = 5;
    /**
     * Google's recognition service reports SERVER_DISCONNECTED if a new listening request
     * arrives while it is still tearing the previous one down, so a resumed turn waits.
     */
    private static final long RESTART_DELAY_MS = 300;
    /**
     * A recognition service that never calls back leaves the caller waiting forever, so
     * startup is bounded. Cold-starting speech services can be slow, hence the generosity.
     */
    private static final long STARTUP_TIMEOUT_MS = 8000;

    private SpeechRecognizer recognizer;
    private Promise startup;
    /** Session identity. Bumped only when the session genuinely ends. */
    private int generation = 0;
    /** Recognizer-instance identity. Bumped on every attempt, including quiet restarts. */
    private int attempt = 0;
    private String locale = "en-US";
    private long silenceWindowMs = 60000;
    private long lastSpeechAt = 0;
    private long attemptStartedAt = 0;
    private int fastFailures = 0;
    private final Handler handler = new Handler(Looper.getMainLooper());

    public TranslatorSpeechModule(ReactApplicationContext context) { super(context); }

    @Override
    public String getName() { return "TranslatorSpeech"; }

    /**
     * Resolve only when Android reports that the microphone is ready.
     *
     * @param silenceWindowMs how long continuous silence may last before the turn ends.
     */
    @ReactMethod
    public void startSystemTranscription(String locale, double silenceWindowMs, Promise promise) {
        getReactApplicationContext().runOnUiQueueThread(() -> {
            release();
            if (!SpeechRecognizer.isRecognitionAvailable(getReactApplicationContext())) {
                promise.reject("unavailable", "No speech recognition service is installed.");
                return;
            }
            this.locale = locale;
            this.silenceWindowMs = clamp((long) silenceWindowMs);
            this.lastSpeechAt = SystemClock.elapsedRealtime();
            this.fastFailures = 0;
            startup = promise;
            final int sessionToken = generation;
            handler.postDelayed(() -> {
                if (sessionToken != generation || startup == null) return;
                startup.reject("timeout", "The microphone did not start. Please try again.");
                startup = null;
                release();
            }, STARTUP_TIMEOUT_MS);
            listen();
        });
    }

    private static long clamp(long value) {
        return Math.max(MIN_WINDOW_MS, Math.min(MAX_WINDOW_MS, value));
    }

    /**
     * Create the session's single recognizer. Resuming after a pause reuses this instance:
     * destroying and immediately recreating one makes the platform service drop the
     * replacement with SERVER_DISCONNECTED, which turns a pause into a failed turn.
     */
    private void listen() {
        final int sessionToken = generation;
        final int attemptToken = ++attempt;
        try {
            recognizer = SpeechRecognizer.createSpeechRecognizer(getReactApplicationContext());
            recognizer.setRecognitionListener(new RecognitionListener() {
                /** Late callbacks from a destroyed instance must never reach the session. */
                private boolean stale() { return sessionToken != generation || attemptToken != attempt; }

                @Override public void onReadyForSpeech(Bundle params) {
                    if (stale()) return;
                    if (startup != null) { startup.resolve(null); startup = null; }
                }
                @Override public void onBeginningOfSpeech() {
                    if (stale()) return;
                    lastSpeechAt = SystemClock.elapsedRealtime();
                    fastFailures = 0;
                }
                @Override public void onBufferReceived(byte[] buffer) {}
                @Override public void onEndOfSpeech() {}
                @Override public void onEvent(int type, Bundle params) {}
                @Override public void onRmsChanged(float rms) {
                    if (stale()) return;
                    WritableMap data = Arguments.createMap();
                    data.putDouble("level", Math.max(0, Math.min(1, (rms + 2) / 10)));
                    emit("onSpeechLevel", data);
                }
                @Override public void onError(int code) {
                    if (stale()) return;
                    if (startup != null) { startup.reject("recognition", "Speech recognition could not start."); startup = null; }
                    if (isSilence(code) || isTransient(code)) { handleSilence(); return; }
                    WritableMap data = Arguments.createMap();
                    data.putInt("code", code);
                    emit("onSpeechError", data);
                    release();
                }
                @Override public void onResults(Bundle results) { result(results, true); }
                @Override public void onPartialResults(Bundle results) { result(results, false); }

                private void result(Bundle results, boolean isFinal) {
                    if (stale()) return;
                    ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    boolean heard = matches != null && !matches.isEmpty() && !matches.get(0).trim().isEmpty();
                    if (heard) {
                        lastSpeechAt = SystemClock.elapsedRealtime();
                        fastFailures = 0;
                        WritableMap data = Arguments.createMap();
                        data.putString("text", matches.get(0));
                        data.putBoolean("isFinal", isFinal);
                        emit("onSpeechResult", data);
                        if (isFinal) release();
                        return;
                    }
                    // An empty final result is silence, not a failure to understand speech.
                    if (isFinal) handleSilence();
                }
            });
            startAttempt();
        } catch (Exception error) {
            if (startup != null) { startup.reject("recognition", "Could not open speech recognition."); startup = null; }
            release();
        }
    }

    /** Begin one listening attempt on the session's existing recognizer. */
    private void startAttempt() {
        if (recognizer == null) return;
        attemptStartedAt = SystemClock.elapsedRealtime();
        recognizer.startListening(buildIntent());
    }

    /** Recognition services differ on which code they use for "heard nothing". */
    private boolean isSilence(int code) {
        return code == SpeechRecognizer.ERROR_SPEECH_TIMEOUT || code == SpeechRecognizer.ERROR_NO_MATCH;
    }

    /**
     * Transient service faults. These say the platform dropped the request, not that the
     * user stopped talking, so they resume the turn under the same fast-failure guard.
     */
    private boolean isTransient(int code) {
        return code == SpeechRecognizer.ERROR_RECOGNIZER_BUSY
            || code == SpeechRecognizer.ERROR_SERVER_DISCONNECTED
            || code == SpeechRecognizer.ERROR_NETWORK_TIMEOUT;
    }

    /**
     * Silence inside the budget resumes listening without telling the user anything. Only
     * an exhausted budget ends the turn, and it is reported as a completion so a natural
     * pause never surfaces as an error.
     */
    private void handleSilence() {
        long now = SystemClock.elapsedRealtime();
        long silentFor = now - lastSpeechAt;
        if (now - attemptStartedAt < FAST_FAILURE_MS) fastFailures++;
        if (silentFor < silenceWindowMs && fastFailures < MAX_FAST_FAILURES) {
            final int sessionToken = generation;
            if (recognizer != null) recognizer.cancel();
            handler.postDelayed(() -> {
                if (sessionToken != generation) return;
                startAttempt();
            }, RESTART_DELAY_MS);
            return;
        }
        WritableMap data = Arguments.createMap();
        data.putDouble("silentForMs", silentFor);
        data.putBoolean("exhausted", fastFailures < MAX_FAST_FAILURES);
        emit("onSpeechSilenceTimeout", data);
        release();
    }

    /** Destroy the current recognizer without ending the session. */
    private void disposeRecognizer() {
        SpeechRecognizer previous = recognizer;
        recognizer = null;
        if (previous != null) { previous.cancel(); previous.destroy(); }
    }

    private Intent buildIntent() {
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale);
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        // No silence extras are set, deliberately.
        //
        // They control when the service gives up, and every value is a bad trade. Short
        // makes it abandon within a second and restart constantly, leaving the microphone
        // deaf for most of each cycle; long delays the result the speaker is waiting for.
        // The platform default gives the longest live window and the fewest restarts, and
        // the silence budget above already provides the continuity these were added for.
        // Two regressions came from setting them; the fix is not a better number.
        return intent;
    }

    /** Invalidate listeners before destroy, since Android can deliver late callbacks. */
    private void release() {
        generation++;
        attempt++;
        handler.removeCallbacksAndMessages(null);
        if (startup != null) { startup.reject("cancelled", "Speech recognition stopped."); startup = null; }
        disposeRecognizer();
    }

    @ReactMethod
    public void stopSystemTranscription(Promise promise) {
        getReactApplicationContext().runOnUiQueueThread(() -> { release(); promise.resolve(null); });
    }

    @ReactMethod public void addListener(String name) {}
    @ReactMethod public void removeListeners(double count) {}

    private void emit(String name, WritableMap data) {
        getReactApplicationContext().getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit(name, data);
    }

    /** A React instance teardown must not leave a microphone or recognizer running. */
    @Override public void invalidate() {
        getReactApplicationContext().runOnUiQueueThread(this::release);
        super.invalidate();
    }
}
