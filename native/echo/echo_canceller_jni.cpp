// JNI bridge for com.translater.recognition.EchoCanceller: WebRTC AEC3 (audio processing module)
// fed with the app's own playback as the far-end reference and the microphone as the near end.
//
// Invariants: one AudioProcessing instance per handle; Java makes every call from the capture thread,
// so no call here races another or destroy; frames are exactly 10 ms of mono 16-bit PCM. Noise
// suppression and gain control stay off: the recogniser has its own gain, and suppression has lowered
// recognition accuracy on processed input before (docs/DEVICE_CEILING.md). The suppressed output is
// used; AEC3's linear output read as digital silence on the S24 (docs/FLUID_INTERPRETATION.md).
#include <jni.h>

#include <cmath>
#include <vector>

#include "api/audio/audio_processing.h"
#include "api/scoped_refptr.h"

namespace {

struct Canceller {
    webrtc::scoped_refptr<webrtc::AudioProcessing> apm;
    std::vector<int16_t> buffer;
};

Canceller* from(jlong handle) { return reinterpret_cast<Canceller*>(handle); }

int process(JNIEnv* env, jlong handle, jshortArray frame, jint rate, bool render) {
    Canceller* canceller = from(handle);
    jsize length = env->GetArrayLength(frame);
    if (canceller == nullptr || length != rate / 100) return -1;
    canceller->buffer.resize(length);
    env->GetShortArrayRegion(frame, 0, length, canceller->buffer.data());
    webrtc::StreamConfig config(rate, 1);
    int16_t* data = canceller->buffer.data();
    int result = render ? canceller->apm->ProcessReverseStream(data, config, config, data)
                        : canceller->apm->ProcessStream(data, config, config, data);
    if (!render) env->SetShortArrayRegion(frame, 0, length, data);
    return result;
}

}  // namespace

extern "C" {

JNIEXPORT jlong JNICALL Java_com_translater_recognition_EchoCanceller_nativeCreate(JNIEnv*, jclass, jint) {
    webrtc::AudioProcessing::Config config;
    config.echo_canceller.enabled = true;
    config.echo_canceller.mobile_mode = false;  // full AEC3, not the reduced mobile canceller
    config.high_pass_filter.enabled = true;
    auto apm = webrtc::AudioProcessingBuilder().Create();
    if (!apm) return 0;
    apm->ApplyConfig(config);
    return reinterpret_cast<jlong>(new Canceller{apm, {}});
}

JNIEXPORT jint JNICALL Java_com_translater_recognition_EchoCanceller_nativeRender(JNIEnv* env, jclass, jlong handle, jshortArray frame, jint rate) {
    return process(env, handle, frame, rate, true);
}

JNIEXPORT jint JNICALL Java_com_translater_recognition_EchoCanceller_nativeCapture(JNIEnv* env, jclass, jlong handle, jshortArray frame, jint rate) {
    return process(env, handle, frame, rate, false);
}

JNIEXPORT jdouble JNICALL Java_com_translater_recognition_EchoCanceller_nativeErle(JNIEnv*, jclass, jlong handle) {
    Canceller* canceller = from(handle);
    if (canceller == nullptr) return NAN;
    webrtc::AudioProcessingStats stats = canceller->apm->GetStatistics();
    return stats.echo_return_loss_enhancement ? *stats.echo_return_loss_enhancement : NAN;
}

JNIEXPORT void JNICALL Java_com_translater_recognition_EchoCanceller_nativeDestroy(JNIEnv*, jclass, jlong handle) {
    delete from(handle);
}

}  // extern "C"
