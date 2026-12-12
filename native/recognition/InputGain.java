package com.translater.recognition;

/**
 * Raises distant speech to a steady level before recognition.
 *
 * VOICE_RECOGNITION capture has no automatic gain, so a person a metre or two away arrives far
 * quieter than someone talking into the phone, and the recognizer (which does not normalise
 * level) drops most of it. This follows the speech level and applies digital gain.
 *
 * Invariants: gain is never below 1, so close speech is untouched; it only rises on frames
 * clearly above the tracked noise floor; the noise floor is never lifted above NOISE_CEILING,
 * because amplified room noise becomes invented words; and a frame is never clipped.
 * Gain cannot recover speech buried in noise or reverberation; that needs a real front end.
 */
public final class InputGain {
    // Replay bench, 13 September 2026, on the pinned Zipformer: speech at -20 dBFS was word-perfect,
    // -30 dBFS lost words and -40 dBFS produced nothing, while steady room noise alone produced no
    // words even at -25 dBFS. Absolute speech level is the recognizer's limit, so the gain may be
    // large and the noise ceiling loose. Transient or babble noise is not yet measured.
    static final float TARGET_RMS = 0.1f;        // about -20 dBFS for speech
    static final float MAX_GAIN = 31.6f;         // +30 dB
    static final float NOISE_CEILING = 0.0316f;  // amplified noise stays below about -30 dBFS
    static final float SPEECH_MARGIN = 4f;       // 12 dB above the noise floor counts as speech
    static final float MIN_SPEECH_RMS = 0.0015f; // ignore anything quieter than about -56 dBFS
    static final float PEAK_LIMIT = 0.9f;
    static final float DIGITAL_SILENCE = 0.00005f; // about -86 dBFS, below any real microphone floor

    private float gain = 1f;
    private float noise = -1f;
    private float lastRms = 0f;
    /**
     * Whether any speech frame has set the gain yet. The first one jumps straight to its level: rising 15%
     * a frame from +0 dB took about 3 s to reach +23 dB on the S24 (14 September 2026), and the voice
     * detector missed the whole first line of a conversation at around -47 dBFS. Later frames still rise
     * gradually, and a louder frame still lowers the gain at once, so an overshoot lasts one frame.
     */
    private boolean settled = false;

    /** Apply gain in place to one capture frame and return the gain actually used. */
    public float process(float[] pcm, int count) {
        if (count <= 0) return gain;
        double sum = 0;
        float peak = 0;
        for (int index = 0; index < count; index++) {
            float value = pcm[index];
            sum += value * value;
            peak = Math.max(peak, Math.abs(value));
        }
        float rms = (float) Math.sqrt(sum / count);
        lastRms = rms;
        // Capture often opens with digital silence. Tracking it would pin the noise floor near
        // zero for a minute and disable the noise ceiling, so it neither sets noise nor earns gain.
        if (rms < DIGITAL_SILENCE) return 1f;

        // Minimum follower: drops at once to a quieter frame, rises slowly through speech.
        if (noise < 0 || rms < noise) noise = rms;
        else noise = Math.min(noise * 1.005f, rms); // about 0.4 dB per second, so long speech is not taken for noise

        boolean speech = rms > noise * SPEECH_MARGIN && rms > MIN_SPEECH_RMS;
        float ceiling = Math.max(1f, Math.min(MAX_GAIN, NOISE_CEILING / noise));
        if (speech) {
            float desired = Math.max(1f, Math.min(ceiling, TARGET_RMS / rms));
            // Fall quickly when speech gets louder, rise gradually so a single loud word does not pump.
            gain = !settled || desired < gain ? desired : gain + (desired - gain) * 0.15f;
            settled = true;
        }
        gain = Math.max(1f, Math.min(gain, ceiling));

        float applied = peak * gain > PEAK_LIMIT ? Math.max(1f, PEAK_LIMIT / peak) : gain;
        if (applied != 1f) for (int index = 0; index < count; index++) pcm[index] *= applied;
        return applied;
    }

    public float gain() { return gain; }
    public float noiseFloor() { return Math.max(noise, 0f); }
    public float lastRms() { return lastRms; }

    public static double decibels(float value) { return 20 * Math.log10(Math.max(value, 1e-6f)); }
}
