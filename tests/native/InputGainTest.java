package com.translater.recognition;

import java.util.Random;

/** Synthetic room levels: quiet distant speech is raised, noise and close speech are not. */
public final class InputGainTest {
    private static final int FRAME = 1600;

    private static float[] tone(float amplitude, int phase) {
        float[] frame = new float[FRAME];
        for (int index = 0; index < FRAME; index++) {
            frame[index] = amplitude * (float) Math.sin(2 * Math.PI * 220 * (phase * FRAME + index) / 16000.0);
        }
        return frame;
    }

    private static float[] noise(Random random, float rms) {
        float[] frame = new float[FRAME];
        for (int index = 0; index < FRAME; index++) frame[index] = (float) random.nextGaussian() * rms;
        return frame;
    }

    private static float rms(float[] frame) {
        double sum = 0;
        for (float value : frame) sum += value * value;
        return (float) Math.sqrt(sum / frame.length);
    }

    private static float peak(float[] frame) {
        float peak = 0;
        for (float value : frame) peak = Math.max(peak, Math.abs(value));
        return peak;
    }

    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    public static void main(String[] args) {
        Random random = new Random(4);

        // Quiet room, distant talker at about -40 dBFS: raised toward speech level within a second or two.
        InputGain distant = new InputGain();
        for (int index = 0; index < 20; index++) distant.process(noise(random, 0.0005f), FRAME);
        float[] frame = null;
        for (int index = 0; index < 30; index++) { frame = tone(0.014f, index); distant.process(frame, FRAME); }
        check(distant.gain() > 6f, "distant speech was not raised: gain " + distant.gain());
        check(rms(frame) > 0.06f, "distant speech still quiet: rms " + rms(frame));

        // The first speech of a session is raised at once: a gradual rise from +0 dB missed a whole first line on the S24.
        InputGain opening = new InputGain();
        for (int index = 0; index < 20; index++) opening.process(noise(random, 0.0005f), FRAME);
        float[] firstWord = tone(0.006f, 0);
        opening.process(firstWord, FRAME);
        check(rms(firstWord) > 0.06f, "first speech frame not raised: rms " + rms(firstWord));
        // After that the gain moves gradually again, and still drops at once for louder speech.
        float before = opening.gain();
        opening.process(tone(0.003f, 1), FRAME);
        check(opening.gain() < before * 2f * 0.5f + before * 0.5f + 0.01f && opening.gain() > before, "later rises are gradual: " + before + " to " + opening.gain());
        float[] louder = tone(0.05f, 2);
        opening.process(louder, FRAME);
        check(peak(louder) <= InputGain.PEAK_LIMIT + 1e-4f, "louder speech after the jump clipped: " + peak(louder));

        // Silence after speech keeps the room noise below the ceiling rather than amplifying it.
        float[] quiet = null;
        for (int index = 0; index < 50; index++) { quiet = noise(random, 0.0005f); distant.process(quiet, FRAME); }
        check(rms(quiet) <= InputGain.NOISE_CEILING * 1.2f, "room noise amplified: rms " + rms(quiet));

        // Noise alone never earns gain.
        InputGain room = new InputGain();
        for (int index = 0; index < 100; index++) room.process(noise(random, 0.003f), FRAME);
        check(room.gain() < 1.5f, "steady noise raised gain: " + room.gain());

        // A noisy room caps gain so its noise floor is not lifted, even when a quiet voice appears.
        InputGain loud = new InputGain();
        for (int index = 0; index < 20; index++) loud.process(noise(random, 0.004f), FRAME);
        for (int index = 0; index < 30; index++) loud.process(tone(0.03f, index), FRAME);
        check(loud.gain() <= InputGain.NOISE_CEILING / loud.noiseFloor() + 0.01f || loud.gain() == 1f, "gain exceeded noise ceiling");

        // Close speech is left alone and never clipped.
        InputGain close = new InputGain();
        for (int index = 0; index < 20; index++) close.process(noise(random, 0.0005f), FRAME);
        for (int index = 0; index < 30; index++) {
            frame = tone(0.5f, index);
            float applied = close.process(frame, FRAME);
            check(applied >= 1f && applied < 1.9f, "close speech gain " + applied);
            check(peak(frame) <= InputGain.PEAK_LIMIT + 1e-4f || applied == 1f, "clipped: peak " + peak(frame));
        }

        // A sudden loud word after quiet speech is limited, not clipped.
        for (int index = 30; index < 31; index++) {
            frame = tone(0.8f, index);
            distant.process(tone(0.014f, index), FRAME);
            distant.process(frame, FRAME);
            check(peak(frame) <= 0.95f, "loud word clipped after quiet speech: " + peak(frame));
        }

        // Leading digital silence must not pin the noise floor near zero and disable the ceiling.
        InputGain startup = new InputGain();
        for (int index = 0; index < 10; index++) startup.process(new float[FRAME], FRAME);
        for (int index = 0; index < 20; index++) startup.process(noise(random, 0.002f), FRAME);
        check(startup.noiseFloor() > 0.001f, "noise floor pinned by startup silence: " + startup.noiseFloor());
        for (int index = 0; index < 30; index++) startup.process(tone(0.004f, index), FRAME);
        float[] gap = noise(random, 0.002f);
        startup.process(gap, FRAME);
        check(rms(gap) <= InputGain.NOISE_CEILING * 1.3f, "room noise amplified after startup silence: " + rms(gap));

        // Empty reads change nothing.
        check(new InputGain().process(new float[0], 0) == 1f, "empty frame changed gain");
    }
}
