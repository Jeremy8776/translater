package com.translater.speech;

/** Known signals exercise the actual native maths without microphones or Android. */
public final class AudioChannelMetricsTest {
    private static void near(double actual, double expected) {
        if (Math.abs(actual - expected) > 1e-8) throw new AssertionError(actual + " != " + expected);
    }

    public static void main(String[] args) {
        AudioChannelMetrics duplicate = new AudioChannelMetrics(2);
        duplicate.accept(new short[] { 1000, 1000, -1000, -1000, 2000, 2000, -2000, -2000 }, 8);
        near(duplicate.correlation(), 1);
        near(duplicate.db(0), duplicate.db(1));
        AudioChannelMetrics opposite = new AudioChannelMetrics(2);
        opposite.accept(new short[] { 1000, -1000, -1000, 1000 }, 4);
        near(opposite.correlation(), -1);
        AudioChannelMetrics different = new AudioChannelMetrics(2);
        different.accept(new short[] { 1000, 1000, 1000, -1000, -1000, 1000, -1000, -1000 }, 8);
        near(different.correlation(), 0);
        AudioChannelMetrics silence = new AudioChannelMetrics(2);
        silence.accept(new short[8], 8);
        if (silence.correlation() != null) throw new AssertionError("Silence cannot establish channel similarity");
        near(silence.db(), -96);
        AudioChannelMetrics mono = new AudioChannelMetrics(1);
        mono.accept(new short[] { 32767, -32768, 0, 0 }, 4);
        near(mono.clipping(), 50);
        if (mono.correlation() != null) throw new AssertionError("Mono has no second channel");
        try { duplicate.accept(new short[3], 3); throw new AssertionError("Partial frames must reject"); }
        catch (IllegalArgumentException expected) { }
        System.out.println("Native channel measurements passed");
    }
}
