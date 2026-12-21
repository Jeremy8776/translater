package com.translater.recognition;

/**
 * Removes the phone's own translated speech from the microphone before recognition, using WebRTC
 * AEC3 with the exact PCM the app plays as its reference.
 *
 * The platform AcousticEchoCanceler left almost every spoken translation in the recogniser's input on
 * the S24 (docs/FLUID_INTERPRETATION.md), because it only sees the device's output mix. The app
 * synthesises every word it says, so it can hand the canceller the clean source instead. Playback
 * frames are timestamped when they will sound and released by ReferenceQueue against capture time,
 * so the canceller sees the reference just before the microphone audio that contains its echo.
 *
 * Invariants: at most one canceller is active, belonging to the running capture; render() may be
 * called from the playback thread at any time and only queues; every native call happens on the
 * capture thread inside capture() or close(); frames are 10 ms, mono, 16-bit.
 */
public final class EchoCanceller implements AutoCloseable {
    private static final boolean LOADED = load();
    private static volatile EchoCanceller active;

    private final int captureRate;
    private final short[] captureFrame;
    private final ReferenceQueue reference = new ReferenceQueue();
    private long handle;

    private EchoCanceller(long handle, int captureRate) {
        this.handle = handle;
        this.captureRate = captureRate;
        this.captureFrame = new short[captureRate / 100];
    }

    private static boolean load() {
        try { System.loadLibrary("translater_echo"); return true; }
        catch (UnsatisfiedLinkError error) { return false; }
    }

    public static boolean available() { return LOADED; }

    /** Start cancelling for a capture at this rate; null when the native library is missing. */
    public static EchoCanceller start(int captureRate) {
        if (!LOADED) return null;
        long handle = nativeCreate(captureRate);
        if (handle == 0) return null;
        EchoCanceller canceller = new EchoCanceller(handle, captureRate);
        active = canceller;
        return canceller;
    }

    /**
     * Playback thread: one 10 ms frame (rate / 100 samples) and the System.nanoTime at which it will
     * leave the speaker. Does nothing when no capture is running. A replay recording also gets the frame.
     */
    public static void render(short[] frame, int rate, long presentNanos) {
        record(frame, rate, presentNanos);
        EchoCanceller canceller = active;
        if (canceller != null && rate >= 8000 && frame.length == rate / 100) canceller.reference.push(frame.clone(), rate, presentNanos);
    }

    /** Playback the microphone hears but this canceller must not treat (Listen's replies): only a replay recording gets it. */
    public static void record(short[] frame, int rate, long presentNanos) { ReferenceTrack.offer(frame, rate, presentNanos); }

    /**
     * Capture thread: cancel echo in place, 10 ms at a time. captureNanos is when the first sample was
     * recorded, on the System.nanoTime clock. A trailing partial frame passes through unchanged.
     */
    public void capture(short[] pcm, int count, long captureNanos) {
        if (handle == 0) return;
        int frame = captureFrame.length;
        long frameNanos = 1_000_000_000L * frame / captureRate;
        for (int offset = 0, index = 0; offset + frame <= count; offset += frame, index++) {
            reference.releaseFor(captureNanos + index * frameNanos, due -> nativeRender(handle, due.samples, due.rate));
            System.arraycopy(pcm, offset, captureFrame, 0, frame);
            nativeCapture(handle, captureFrame, captureRate);
            System.arraycopy(captureFrame, 0, pcm, offset, frame);
        }
    }

    /** Echo return loss enhancement in dB, or NaN until the canceller has measured some echo. */
    public double erleDb() { return handle == 0 ? Double.NaN : nativeErle(handle); }

    /** Playback frames dropped because they were stale or the queue was full; a sign of misaligned clocks. */
    public int droppedReference() { return reference.dropped(); }

    @Override public void close() {
        if (active == this) active = null;
        if (handle != 0) { nativeDestroy(handle); handle = 0; }
    }

    private static native long nativeCreate(int captureRate);
    private static native int nativeRender(long handle, short[] frame, int rate);
    private static native int nativeCapture(long handle, short[] frame, int rate);
    private static native double nativeErle(long handle);
    private static native void nativeDestroy(long handle);
}
