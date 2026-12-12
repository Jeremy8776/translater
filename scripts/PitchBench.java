package com.translater.recognition;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * Host bench for PitchGender: its verdict on every labelled line, so a change to the estimator is
 * measured against the same voices rather than judged by ear on one session.
 *
 * Reads the 16 kHz mono WAVs scripts/pitch-bench.py prepares and halves the rate exactly as
 * RollingRecognizer does before estimating, so the numbers are what the phone would produce.
 * Prints one tab-separated row per file: name, median Hz, voiced frames, verdict.
 */
public final class PitchBench {
    public static void main(String[] args) throws Exception {
        for (String path : args) {
            float[] samples = read(new File(path));
            PitchGender.Estimate estimate = PitchGender.estimate(halfRate(samples), 8000);
            PitchGender.Gender verdict = estimate.verdict();
            System.out.println(new File(path).getName() + "\t" + Math.round(estimate.medianHz) + "\t"
                + estimate.voicedFrames + "\t" + (verdict == null ? "none" : verdict.name().toLowerCase())
                + "	" + String.format(java.util.Locale.ROOT, "%.3f", estimate.aperiodicity));
        }
    }

    private static float[] read(File path) throws Exception {
        List<short[]> blocks = new ArrayList<>();
        int total = 0;
        try (WavSource source = WavSource.open(path)) {
            while (true) {
                short[] block = new short[16000];
                int count = source.read(block);
                if (count <= 0) break;
                blocks.add(java.util.Arrays.copyOf(block, count));
                total += count;
            }
        }
        float[] samples = new float[total];
        int at = 0;
        for (short[] block : blocks) for (short value : block) samples[at++] = value / 32768.0f;
        return samples;
    }

    /** Mirrors RollingRecognizer.halfRate: averaging pairs low-passes before decimating to 8 kHz. */
    private static float[] halfRate(float[] samples) {
        float[] half = new float[samples.length / 2];
        for (int index = 0; index < half.length; index++) half[index] = (samples[2 * index] + samples[2 * index + 1]) * 0.5f;
        return half;
    }
}
