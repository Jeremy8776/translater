// JNI bridge for com.translater.translate.LlmTranslatorModule: offline Chinese/English translation with
// Hy-MT2-1.8B (Apache 2.0) through llama.cpp.
//
// Invariants: one model and one context per handle; calls on a handle are serialised by its mutex, so
// the Java side may call from any worker thread; every translation starts from an empty KV cache, so
// earlier phrases never leak into a later one; decoding is greedy with the model card's light
// repetition penalty, so the same sentence always translates the same way. Text crosses JNI as UTF-8
// bytes because NewStringUTF expects modified UTF-8.
#include <jni.h>

#include <mutex>
#include <string>
#include <vector>

#include "llama.h"

namespace {

struct Translator {
    llama_model* model;
    llama_context* context;
    const llama_vocab* vocab;
    std::mutex lock;
};

std::once_flag backend;

Translator* from(jlong handle) { return reinterpret_cast<Translator*>(handle); }

std::string text(JNIEnv* env, jbyteArray bytes) {
    jsize length = env->GetArrayLength(bytes);
    std::string value(static_cast<size_t>(length), '\0');
    env->GetByteArrayRegion(bytes, 0, length, reinterpret_cast<jbyte*>(value.data()));
    return value;
}

/** The model's own chat template around one user turn; the raw prompt if the template is unknown. */
std::string chat(const llama_model* model, const std::string& prompt) {
    const char* tmpl = llama_model_chat_template(model, nullptr);
    llama_chat_message message{"user", prompt.c_str()};
    std::vector<char> buffer(prompt.size() * 2 + 256);
    int32_t size = llama_chat_apply_template(tmpl, &message, 1, true, buffer.data(), static_cast<int32_t>(buffer.size()));
    if (size < 0) return prompt;
    if (size > static_cast<int32_t>(buffer.size())) {
        buffer.resize(static_cast<size_t>(size));
        size = llama_chat_apply_template(tmpl, &message, 1, true, buffer.data(), size);
    }
    return std::string(buffer.data(), static_cast<size_t>(size));
}

}  // namespace

extern "C" {

JNIEXPORT jlong JNICALL Java_com_translater_translate_LlmTranslatorModule_nativeLoad(JNIEnv* env, jclass, jstring path, jint threads, jint contextSize) {
    std::call_once(backend, [] { llama_backend_init(); });
    const char* file = env->GetStringUTFChars(path, nullptr);
    llama_model_params modelParams = llama_model_default_params();
    modelParams.n_gpu_layers = 0;
    llama_model* model = llama_model_load_from_file(file, modelParams);
    env->ReleaseStringUTFChars(path, file);
    if (model == nullptr) return 0;
    llama_context_params contextParams = llama_context_default_params();
    contextParams.n_ctx = static_cast<uint32_t>(contextSize);
    contextParams.n_batch = static_cast<uint32_t>(contextSize);
    contextParams.n_threads = threads;
    contextParams.n_threads_batch = threads;
    llama_context* context = llama_init_from_model(model, contextParams);
    if (context == nullptr) { llama_model_free(model); return 0; }
    return reinterpret_cast<jlong>(new Translator{model, context, llama_model_get_vocab(model), {}});
}

/** The translation as UTF-8 bytes, or null when the prompt does not fit or decoding fails. */
JNIEXPORT jbyteArray JNICALL Java_com_translater_translate_LlmTranslatorModule_nativeTranslate(JNIEnv* env, jclass, jlong handle, jbyteArray promptBytes, jint maxTokens) {
    Translator* translator = from(handle);
    if (translator == nullptr) return nullptr;
    std::lock_guard<std::mutex> guard(translator->lock);
    std::string formatted = chat(translator->model, text(env, promptBytes));

    int32_t needed = -llama_tokenize(translator->vocab, formatted.c_str(), static_cast<int32_t>(formatted.size()), nullptr, 0, true, true);
    if (needed <= 0) return nullptr;
    std::vector<llama_token> tokens(static_cast<size_t>(needed));
    if (llama_tokenize(translator->vocab, formatted.c_str(), static_cast<int32_t>(formatted.size()), tokens.data(), needed, true, true) < 0) return nullptr;
    if (needed + maxTokens > static_cast<int32_t>(llama_n_ctx(translator->context))) return nullptr;

    llama_memory_clear(llama_get_memory(translator->context), true);
    llama_sampler* sampler = llama_sampler_chain_init(llama_sampler_chain_default_params());
    llama_sampler_chain_add(sampler, llama_sampler_init_penalties(llama_vocab_n_tokens(translator->vocab), 64, 1.05f, 0.0f, 0.0f));
    llama_sampler_chain_add(sampler, llama_sampler_init_greedy());

    std::string output;
    bool failed = llama_decode(translator->context, llama_batch_get_one(tokens.data(), needed)) != 0;
    char piece[256];
    for (int32_t step = 0; !failed && step < maxTokens; ++step) {
        llama_token token = llama_sampler_sample(sampler, translator->context, -1);
        if (llama_vocab_is_eog(translator->vocab, token)) break;
        int32_t length = llama_token_to_piece(translator->vocab, token, piece, sizeof(piece), 0, false);
        if (length > 0) output.append(piece, static_cast<size_t>(length));
        failed = llama_decode(translator->context, llama_batch_get_one(&token, 1)) != 0;
    }
    llama_sampler_free(sampler);
    if (failed) return nullptr;

    jbyteArray result = env->NewByteArray(static_cast<jsize>(output.size()));
    env->SetByteArrayRegion(result, 0, static_cast<jsize>(output.size()), reinterpret_cast<const jbyte*>(output.data()));
    return result;
}

JNIEXPORT void JNICALL Java_com_translater_translate_LlmTranslatorModule_nativeFree(JNIEnv*, jclass, jlong handle) {
    Translator* translator = from(handle);
    if (translator == nullptr) return;
    {
        std::lock_guard<std::mutex> guard(translator->lock);
        llama_free(translator->context);
        llama_model_free(translator->model);
    }
    delete translator;
}

}  // extern "C"
