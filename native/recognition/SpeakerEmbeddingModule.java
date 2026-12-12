package com.translater.recognition;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableArray;
import com.facebook.react.bridge.WritableArray;
import com.k2fsa.sherpa.onnx.OnlineStream;
import com.k2fsa.sherpa.onnx.SpeakerEmbeddingExtractor;
import com.k2fsa.sherpa.onnx.SpeakerEmbeddingExtractorConfig;
import java.io.File;

/**
 * Turns a stretch of speech into a voiceprint vector.
 *
 * This is what separates two people who share a language, which the spoken language alone
 * cannot do. It produces a vector and nothing else: no audio is retained here, and the
 * comparison and storage happen above this layer.
 *
 * The extractor is loaded once and reused. It holds a model, so constructing one per
 * utterance would reload it and make attribution slower than the speech it describes.
 */
public final class SpeakerEmbeddingModule extends ReactContextBaseJavaModule {
    private SpeakerEmbeddingExtractor extractor;

    public SpeakerEmbeddingModule(ReactApplicationContext context) { super(context); }

    @Override public String getName() { return "SpeakerEmbedding"; }

    /** Load the embedding model from app storage. Absent model means no voice matching. */
    @ReactMethod
    public synchronized void load(String modelPath, Promise promise) {
        try {
            if (!new File(modelPath).isFile()) {
                promise.reject("MISSING_MODEL", "The voice model is not on this phone yet.");
                return;
            }
            release();
            extractor = new SpeakerEmbeddingExtractor(null, new SpeakerEmbeddingExtractorConfig(
                modelPath, 1, false, "cpu"));
            promise.resolve(extractor.dim());
        } catch (Exception error) {
            release();
            promise.reject("MODEL_LOAD", "The voice model could not be loaded.");
        }
    }

    @ReactMethod
    public synchronized void isLoaded(Promise promise) { promise.resolve(extractor != null); }

    /**
     * Compute one voiceprint from 16 kHz mono samples.
     *
     * Rejects rather than returning a zero vector when the audio is too short to judge: a
     * meaningless vector compared against a profile produces a confident wrong answer,
     * which is worse than admitting the speaker is unresolved.
     */
    @ReactMethod
    public void compute(ReadableArray samples, Promise promise) {
        SpeakerEmbeddingExtractor active;
        synchronized (this) { active = extractor; }
        if (active == null) { promise.reject("NOT_LOADED", "Load the voice model before matching a speaker."); return; }
        OnlineStream stream = null;
        try {
            float[] pcm = new float[samples.size()];
            for (int index = 0; index < samples.size(); index++) pcm[index] = (float) samples.getDouble(index);
            stream = active.createStream();
            stream.acceptWaveform(pcm, 16000);
            stream.inputFinished();
            if (!active.isReady(stream)) {
                promise.reject("TOO_SHORT", "That was too short to recognise a voice.");
                return;
            }
            float[] embedding = active.compute(stream);
            WritableArray result = Arguments.createArray();
            for (float value : embedding) result.pushDouble(value);
            promise.resolve(result);
        } catch (Exception error) {
            promise.reject("EMBEDDING", "The voice could not be measured.");
        } finally {
            if (stream != null) stream.release();
        }
    }

    @ReactMethod
    public synchronized void unload(Promise promise) { release(); promise.resolve(null); }

    /** Native memory is held by the extractor, so releasing it is not optional. */
    private synchronized void release() {
        if (extractor != null) { extractor.release(); extractor = null; }
    }

    @Override public void invalidate() { release(); super.invalidate(); }
}
