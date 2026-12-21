package com.translater.recognition;

import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerResult;
import com.k2fsa.sherpa.onnx.OfflineStream;

/**
 * Runs one decode, and gives a finishing decode its second try. A finish is the last chance to hear that audio:
 * no later decode covers it, so a failure or a wrongly silent answer there is speech lost. Which answers count as
 * wrongly silent is DecodeWindow's rule, kept apart because it runs on the host. Call on the decoding thread only.
 */
final class OnceDecoder {
    private static final String LOG = "TranslaterTiming";

    private OnceDecoder() { }

    static OfflineRecognizerResult decode(OfflineRecognizer recognizer, float[] samples) {
        OfflineStream stream = recognizer.createStream();
        try {
            stream.acceptWaveform(samples, RollingRecognizer.RATE);
            recognizer.decode(stream);
            return recognizer.getResult(stream);
        } finally { stream.release(); }
    }

    /** retrySilence is for models that decode once; a rolling model has already shown its earlier steps. */
    static OfflineRecognizerResult finish(OfflineRecognizer recognizer, float[] samples, boolean retrySilence) {
        OfflineRecognizerResult first = null;
        try {
            first = decode(recognizer, samples);
            if (!retrySilence || !DecodeWindow.retry(first.getText(), samples.length)) return first;
        } catch (RuntimeException error) {
            android.util.Log.w(LOG, "finishing decode failed, trying again: " + error.getClass().getSimpleName());
        }
        try {
            OfflineRecognizerResult second = decode(recognizer, DecodeWindow.padded(samples));
            boolean heard = !DecodeWindow.retry(second.getText(), samples.length);
            android.util.Log.i(LOG, "decode of " + samples.length * 1000L / RollingRecognizer.RATE + " ms retried, " + (heard ? "speech found" : "still silent"));
            return second;
        } catch (RuntimeException error) {
            if (first == null) throw error;
            return first;
        }
    }
}
