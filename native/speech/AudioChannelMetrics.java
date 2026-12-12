package com.translater.speech;

/** Windowed channel measurements; no PCM survives a reporting window. */
final class AudioChannelMetrics {
    private final int channels;
    private long frames;
    private long clipped;
    private final double[] sums;
    private final double[] squares;
    private double products;

    AudioChannelMetrics(int channels) {
        if (channels < 1 || channels > 2) throw new IllegalArgumentException("Mono or stereo required");
        this.channels = channels;
        sums = new double[channels];
        squares = new double[channels];
    }

    /** Consume complete interleaved frames so left/right alignment is never guessed. */
    void accept(short[] samples, int count) {
        if (count < 0 || count > samples.length || count % channels != 0) throw new IllegalArgumentException("Incomplete audio frame");
        for (int offset = 0; offset < count; offset += channels) {
            for (int channel = 0; channel < channels; channel++) {
                double value = samples[offset + channel] / 32768.0;
                sums[channel] += value;
                squares[channel] += value * value;
                if (Math.abs(value) >= 0.99) clipped++;
            }
            if (channels == 2) products += (samples[offset] / 32768.0) * (samples[offset + 1] / 32768.0);
            frames++;
        }
    }

    double db(int channel) { return level(frames == 0 ? 0 : squares[channel] / frames); }
    double db() {
        double total = 0;
        for (double value : squares) total += value;
        return level(frames == 0 ? 0 : total / (frames * channels));
    }
    double clipping() { return frames == 0 ? 0 : 100.0 * clipped / (frames * channels); }

    /** Correlation is descriptive only: neither a low nor a high score proves raw spatial input. */
    Double correlation() {
        if (channels != 2 || frames < 2) return null;
        double left = squares[0] - sums[0] * sums[0] / frames;
        double right = squares[1] - sums[1] * sums[1] / frames;
        if (left <= 1e-12 || right <= 1e-12) return null;
        double value = (products - sums[0] * sums[1] / frames) / Math.sqrt(left * right);
        return Math.max(-1, Math.min(1, value));
    }

    private static double level(double meanSquare) { return Math.max(-96, 10 * Math.log10(Math.max(1e-12, meanSquare))); }
}
