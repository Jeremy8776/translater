package com.translater.recognition;

import android.os.SystemClock;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;

/** The payloads recognition sends to JavaScript; src/services/recognitionService.ts reads the same names. */
final class RecognitionEvents {
    private RecognitionEvents() { }

    /**
     * live marks a streaming partial that is for captions only; committed text will follow from SenseVoice.
     * span is the wall-clock ms the sentence's audio was heard, when known. pitch is { median Hz, voiced frames }
     * for a sentence-model clause, used to pick a male or female voice.
     */
    static WritableMap text(String text, boolean isFinal, boolean live, float[] embedding, Long segmentId, long[] span, double[] pitch) {
        WritableMap result = Arguments.createMap();
        result.putString("text", text); result.putBoolean("isFinal", isFinal); result.putBoolean("live", live);
        if (segmentId != null) result.putDouble("segmentId", segmentId);
        if (span != null) { result.putDouble("spokenFrom", span[0]); result.putDouble("spokenTo", span[1]); }
        if (pitch != null) { result.putDouble("voicePitchHz", pitch[0]); result.putDouble("voicedFrames", pitch[1]); }
        if (embedding != null && embedding.length > 0) result.putArray("embedding", voice(embedding));
        result.putDouble("at", SystemClock.elapsedRealtime());
        return result;
    }

    /** One press of Listen's reply button, always answered: text is "" when nothing was said. */
    static WritableMap reply(String text, long from, long to, float pitchHz, int voicedFrames) {
        WritableMap result = Arguments.createMap();
        result.putString("text", text);
        result.putDouble("spokenFrom", from); result.putDouble("spokenTo", to);
        result.putDouble("voicePitchHz", pitchHz); result.putDouble("voicedFrames", voicedFrames);
        return result;
    }

    /** Whose voice a clause already sent was. */
    static WritableMap speaker(long segmentId, float[] embedding) {
        WritableMap result = Arguments.createMap();
        result.putDouble("segmentId", segmentId);
        result.putArray("embedding", voice(embedding));
        return result;
    }

    private static WritableArray voice(float[] embedding) {
        WritableArray voice = Arguments.createArray();
        for (float value : embedding) voice.pushDouble(value);
        return voice;
    }
}
