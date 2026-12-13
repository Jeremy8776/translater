// JNI bridge for com.translater.translate.LlmTranslatorModule: offline Chinese/English translation with
// Hy-MT2-1.8B (Apache 2.0) through llama.cpp. The translation itself, and its invariants, are in
// translator_core.h. The Java side may call from any worker thread. Text crosses JNI as UTF-8 bytes
// because NewStringUTF expects modified UTF-8.
#include <android/log.h>
#include <jni.h>

#include <cstring>
#include <string>

#include "translator_core.h"

namespace {

translater::Translator* from(jlong handle) { return reinterpret_cast<translater::Translator*>(handle); }

std::string text(JNIEnv* env, jbyteArray bytes) {
    jsize length = env->GetArrayLength(bytes);
    std::string value(static_cast<size_t>(length), '\0');
    env->GetByteArrayRegion(bytes, 0, length, reinterpret_cast<jbyte*>(value.data()));
    return value;
}

// llama.cpp logs to stderr, which an app does not have. Warnings, errors, and the lines that say where
// the layers went (the NPU trial needs them) go to logcat; the rest is dropped.
void forward(ggml_log_level level, const char* line, void*) {
    bool placement = std::strstr(line, "ggml-hex") != nullptr || std::strstr(line, "offloaded") != nullptr ||
        std::strstr(line, "buffer size") != nullptr || std::strstr(line, "graph splits") != nullptr;
    if (level == GGML_LOG_LEVEL_WARN || level == GGML_LOG_LEVEL_ERROR || placement) {
        __android_log_write(level == GGML_LOG_LEVEL_ERROR ? ANDROID_LOG_ERROR : ANDROID_LOG_INFO, "TranslaterLlm", line);
    }
}

}  // namespace

extern "C" {

JNIEXPORT jlong JNICALL Java_com_translater_translate_LlmTranslatorModule_nativeLoad(JNIEnv* env, jclass, jstring path, jint threads, jint contextSize, jint gpuLayers) {
    llama_log_set(forward, nullptr);
    const char* file = env->GetStringUTFChars(path, nullptr);
    translater::Translator* translator = translater::load(file, threads, contextSize, gpuLayers);
    env->ReleaseStringUTFChars(path, file);
    return reinterpret_cast<jlong>(translator);
}

/** The translation as UTF-8 bytes, or null when the prompt does not fit or decoding fails. */
JNIEXPORT jbyteArray JNICALL Java_com_translater_translate_LlmTranslatorModule_nativeTranslate(JNIEnv* env, jclass, jlong handle, jbyteArray promptBytes, jint maxTokens) {
    translater::Translator* translator = from(handle);
    if (translator == nullptr) return nullptr;
    std::string output;
    translater::Cost cost;
    bool done = translater::translate(translator, text(env, promptBytes), maxTokens, output, &cost);
    // Logged when the thread count changes, so a run shows when the app lost or regained cores.
    static int32_t loggedThreads = 0;
    if (cost.threads != 0 && cost.threads != loggedThreads) {
        loggedThreads = cost.threads;
        __android_log_print(ANDROID_LOG_INFO, "TranslaterTiming", "llm threads %d (%d cores allowed)", cost.threads, cost.cores);
    }
    if (!done) return nullptr;
    jbyteArray result = env->NewByteArray(static_cast<jsize>(output.size()));
    env->SetByteArrayRegion(result, 0, static_cast<jsize>(output.size()), reinterpret_cast<const jbyte*>(output.data()));
    return result;
}

JNIEXPORT void JNICALL Java_com_translater_translate_LlmTranslatorModule_nativeFree(JNIEnv*, jclass, jlong handle) {
    translater::Translator* translator = from(handle);
    if (translator != nullptr) translater::release(translator);
}

}  // extern "C"
