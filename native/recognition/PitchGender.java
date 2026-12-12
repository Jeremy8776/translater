package com.translater.recognition;

import java.util.Arrays;

/**
 * Voice pitch of a clause, for choosing a male or female translation voice.
 *
 * YIN (de Cheveigné and Kawahara, 2002): the cumulative mean normalised difference of each 40 ms frame,
 * taking the first dip below THRESHOLD between 70 and 350 Hz. Only frames at least half the clause's
 * level are judged, so pauses and reverberation tails do not vote. On family voices through a room it
 * abstained more often than autocorrelation but almost never picked a harmonic, which matters more: an
 * abstention falls back to the speaker's earlier clauses, a wrong verdict gives someone the wrong voice.
 *
 * Measured on 14 labelled Chinese voices and a live S24 room recording (docs/FLUID_INTERPRETATION.md):
 * adult men 106 to 163 Hz, women 208 to 340 Hz; a young male voice (170 to 246 Hz) and a child's voice
 * cannot be separated from women by pitch. Pure Java so it runs on the host.
 */
public final class PitchGender {
    public enum Gender { MALE, FEMALE }

    /** Adult male and female speaking pitch overlap little around here. */
    static final float BOUNDARY_HZ = 165f;
    /** Fewer voiced frames than this gives no verdict. */
    static final int MIN_VOICED_FRAMES = 12;
    private static final float THRESHOLD = 0.15f;
    /**
     * How aperiodic a frame may be and still count as a voice, when no dip passed THRESHOLD.
     * Measured with scripts/pitch-bench.py: the 14 labelled voices across a table read 0.13 to 0.56,
     * the worst of them men whose fundamental sits where room noise is loudest, while white noise and
     * room rumble read 0.86 and 0.88. This sits in that gap, so noise is still refused a voice.
     */
    private static final float APERIODIC_MAX = 0.7f;
    private static final int MIN_HZ = 70;
    private static final int MAX_HZ = 350;

    private PitchGender() { }

    /** Median pitch and how many frames were voiced. */
    public static final class Estimate {
        public final float medianHz;
        public final int voicedFrames;
        /** Median aperiodicity of the judged frames: 0 is a pure tone, 1 is noise with no period at all. */
        public final float aperiodicity;
        Estimate(float medianHz, int voicedFrames) { this(medianHz, voicedFrames, 1f); }
        Estimate(float medianHz, int voicedFrames, float aperiodicity) {
            this.medianHz = medianHz; this.voicedFrames = voicedFrames; this.aperiodicity = aperiodicity;
        }

        /** Null when too few frames were voiced to judge. */
        public Gender verdict() {
            if (voicedFrames < MIN_VOICED_FRAMES) return null;
            return medianHz >= BOUNDARY_HZ ? Gender.FEMALE : Gender.MALE;
        }
    }

    public static Estimate estimate(float[] samples, int rate) {
        int frame = rate / 25;
        int hop = rate / 100;
        int shortest = rate / MAX_HZ;
        int longest = rate / MIN_HZ;
        if (samples == null || samples.length < frame + longest) return new Estimate(0f, 0);
        double total = 0;
        for (float value : samples) total += value * value;
        double level = Math.sqrt(total / samples.length);
        if (level < 1e-5) return new Estimate(0f, 0);

        float[] pitches = new float[(samples.length - frame - longest) / hop + 1];
        float[] aperiodic = new float[pitches.length];
        int voiced = 0;
        double[] difference = new double[longest + 1];
        double[] normalised = new double[longest + 1];
        for (int start = 0; start + frame + longest <= samples.length; start += hop) {
            double energy = 0;
            for (int index = 0; index < frame; index++) energy += samples[start + index] * samples[start + index];
            if (Math.sqrt(energy / frame) < level * 0.5) continue;
            for (int lag = 1; lag <= longest; lag++) {
                double sum = 0;
                for (int index = 0; index < frame; index++) {
                    double delta = samples[start + index] - samples[start + index + lag];
                    sum += delta * delta;
                }
                difference[lag] = sum;
            }
            double running = 0;
            for (int lag = 1; lag <= longest; lag++) {
                running += difference[lag];
                normalised[lag] = running <= 0 ? 1 : difference[lag] * lag / running;
            }
            int chosen = -1;
            int deepest = -1;
            double lowest = Double.MAX_VALUE;
            for (int lag = shortest; lag <= longest; lag++) {
                if (normalised[lag] < lowest) { lowest = normalised[lag]; deepest = lag; }
                if (chosen < 0 && normalised[lag] < THRESHOLD) {
                    // Descend to the bottom of the first dip.
                    chosen = lag;
                    while (chosen < longest && normalised[chosen + 1] < normalised[chosen]) chosen++;
                }
            }
            // Step 4 of the paper: with no dip under the threshold the global minimum still marks the
            // period, provided the frame is periodic enough to be a voice. Without this a man across a
            // table yielded too few frames to judge, and every undecided clause is spoken in the default
            // voice, which is a woman's: men were being given a woman's voice by abstention alone.
            if (chosen < 0 && lowest < APERIODIC_MAX) chosen = deepest;
            if (chosen > 0 && chosen < longest) {
                aperiodic[voiced] = (float) lowest;
                pitches[voiced++] = (float) rate / chosen;
            }
        }
        if (voiced == 0) return new Estimate(0f, 0);
        float[] found = Arrays.copyOf(pitches, voiced);
        Arrays.sort(found);
        float[] noisiness = Arrays.copyOf(aperiodic, voiced);
        Arrays.sort(noisiness);
        return new Estimate(found[voiced / 2], voiced, noisiness[voiced / 2]);
    }
}
