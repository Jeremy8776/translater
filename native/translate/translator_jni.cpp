// JNI bridge for com.translater.translate.LlmTranslatorModule: offline Chinese/English translation with
// Hy-MT2-1.8B (Apache 2.0) through llama.cpp. The translation itself, and its invariants, are in
// translator_core.h. The Java side may call from any worker thread. Text crosses JNI as UTF-8 bytes
// because NewStringUTF expects modified UTF-8.
#include <jni.h>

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

}  // namespace

extern "C" {

JNIEXPORT jlong JNICALL Java_com_translater_translate_LlmTranslatorModule_nativeLoad(JNIEnv* env, jclass, jstring path, jint threads, jint contextSize, jint gpuLayers) {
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
    if (!translater::translate(translator, text(env, promptBytes), maxTokens, output)) return nullptr;
    jbyteArray result = env->NewByteArray(static_cast<jsize>(output.size()));
    env->SetByteArrayRegion(result, 0, static_cast<jsize>(output.size()), reinterpret_cast<const jbyte*>(output.data()));
    return result;
}

JNIEXPORT void JNICALL Java_com_translater_translate_LlmTranslatorModule_nativeFree(JNIEnv*, jclass, jlong handle) {
    translater::Translator* translator = from(handle);
    if (translator != nullptr) translater::release(translator);
}

}  // extern "C"
