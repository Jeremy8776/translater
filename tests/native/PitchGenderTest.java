package com.translater.recognition;

import java.util.Random;

/** Male-range and female-range voiced signals get the right verdict; silence and noise get none. */
public final class PitchGenderTest {
    private static final int RATE = 16000;

    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    /** A voiced sound: a fundamental with falling harmonics, like a vowel. */
    private static float[] voice(float hz, float seconds) {
        float[] samples = new float[(int) (RATE * seconds)];
        for (int index = 0; index < samples.length; index++) {
            double time = (double) index / RATE;
            double value = 0;
            for (int harmonic = 1; harmonic <= 6; harmonic++) value += Math.sin(2 * Math.PI * hz * harmonic * time) / harmonic;
            samples[index] = (float) (0.1 * value);
        }
        return samples;
    }

    public static void main(String[] args) {
        PitchGender.Estimate low = PitchGender.estimate(voice(120f, 1.2f), RATE);
        check(Math.abs(low.medianHz - 120f) < 6f, "120 Hz voice read as " + low.medianHz);
        check(low.verdict() == PitchGender.Gender.MALE, "120 Hz voice not male");

        PitchGender.Estimate high = PitchGender.estimate(voice(240f, 1.2f), RATE);
        check(Math.abs(high.medianHz - 240f) < 12f, "240 Hz voice read as " + high.medianHz);
        check(high.verdict() == PitchGender.Gender.FEMALE, "240 Hz voice not female");

        // Strong harmonics must not be mistaken for the fundamental: a 110 Hz voice stays male.
        PitchGender.Estimate deep = PitchGender.estimate(voice(110f, 1.2f), RATE);
        check(deep.verdict() == PitchGender.Gender.MALE, "harmonic picked for 110 Hz: " + deep.medianHz);

        check(PitchGender.estimate(new float[RATE], RATE).verdict() == null, "silence judged");
        Random random = new Random(3);
        float[] noise = new float[RATE];
        for (int index = 0; index < noise.length; index++) noise[index] = (float) random.nextGaussian() * 0.05f;
        check(PitchGender.estimate(noise, RATE).verdict() == null, "noise judged: " + PitchGender.estimate(noise, RATE).medianHz);
        check(PitchGender.estimate(voice(200f, 0.1f), RATE).verdict() == null, "a clip too short to judge was judged");
        check(PitchGender.estimate(null, RATE).voicedFrames == 0, "null clip");
    }
}
