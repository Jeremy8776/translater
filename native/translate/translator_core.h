// Hy-MT2 translation through llama.cpp, shared by the app's JNI bridge (translator_jni.cpp) and the
// phone-side bench (translator_bench.cpp), so the bench times exactly the code the app runs.
//
// Invariants: one model and one context per Translator; calls on one Translator are serialised by its
// mutex; every translation starts from an empty KV cache, so earlier phrases never leak into a later
// one; decoding is greedy with the model card's light repetition penalty, so the same sentence always
// translates the same way on the same backend. gpuLayers is how many layers leave the CPU (0 for none,
// 99 for all); it does nothing unless the library was built with a GPU or NPU backend
// (scripts/build-translator.ps1 -OpenCL).
#pragma once

#include <chrono>
#include <cstdint>
#include <mutex>
#include <string>
#include <vector>

#include "llama.h"

namespace translater {

struct Translator {
    llama_model* model;
    llama_context* context;
    const llama_vocab* vocab;
    std::mutex lock;
};

/** What one translation cost; the bench reads it, the app ignores it. */
struct Cost {
    int32_t promptTokens = 0;
    int32_t outputTokens = 0;
    double promptMs = 0;
    double outputMs = 0;
};

inline double elapsedMs(std::chrono::steady_clock::time_point since) {
    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - since).count();
}

/** The model's own chat template around one user turn; the raw prompt if the template is unknown. */
inline std::string chat(const llama_model* model, const std::string& prompt) {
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

/** Null when the file does not load or the context cannot be made. */
inline Translator* load(const char* file, int32_t threads, int32_t contextSize, int32_t gpuLayers) {
    static std::once_flag backend;
    std::call_once(backend, [] { llama_backend_init(); });
    llama_model_params modelParams = llama_model_default_params();
    modelParams.n_gpu_layers = gpuLayers;
    // With nothing to offload, name no device. Left to pick, llama.cpp adds every device the library
    // was built with and opens each one when the context is made, so a Hexagon build with no NPU
    // library on the phone failed here with all layers on the CPU ("HTP0 failed to open session").
    static ggml_backend_dev_t noDevices[] = {nullptr};
    if (gpuLayers <= 0) modelParams.devices = noDevices;
    llama_model* model = llama_model_load_from_file(file, modelParams);
    if (model == nullptr) return nullptr;
    llama_context_params contextParams = llama_context_default_params();
    contextParams.n_ctx = static_cast<uint32_t>(contextSize);
    contextParams.n_batch = static_cast<uint32_t>(contextSize);
    contextParams.n_threads = threads;
    contextParams.n_threads_batch = threads;
    llama_context* context = llama_init_from_model(model, contextParams);
    if (context == nullptr) { llama_model_free(model); return nullptr; }
    return new Translator{model, context, llama_model_get_vocab(model), {}};
}

/** False when the prompt does not fit the context or decoding fails; output is then unspecified. */
inline bool translate(Translator* translator, const std::string& prompt, int32_t maxTokens, std::string& output, Cost* cost = nullptr) {
    std::lock_guard<std::mutex> guard(translator->lock);
    std::string formatted = chat(translator->model, prompt);

    int32_t needed = -llama_tokenize(translator->vocab, formatted.c_str(), static_cast<int32_t>(formatted.size()), nullptr, 0, true, true);
    if (needed <= 0) return false;
    std::vector<llama_token> tokens(static_cast<size_t>(needed));
    if (llama_tokenize(translator->vocab, formatted.c_str(), static_cast<int32_t>(formatted.size()), tokens.data(), needed, true, true) < 0) return false;
    if (needed + maxTokens > static_cast<int32_t>(llama_n_ctx(translator->context))) return false;

    llama_memory_clear(llama_get_memory(translator->context), true);
    llama_sampler* sampler = llama_sampler_chain_init(llama_sampler_chain_default_params());
    llama_sampler_chain_add(sampler, llama_sampler_init_penalties(llama_vocab_n_tokens(translator->vocab), 64, 1.05f, 0.0f, 0.0f));
    llama_sampler_chain_add(sampler, llama_sampler_init_greedy());

    output.clear();
    auto began = std::chrono::steady_clock::now();
    bool failed = llama_decode(translator->context, llama_batch_get_one(tokens.data(), needed)) != 0;
    double promptMs = elapsedMs(began);
    began = std::chrono::steady_clock::now();
    int32_t produced = 0;
    char piece[256];
    for (int32_t step = 0; !failed && step < maxTokens; ++step) {
        llama_token token = llama_sampler_sample(sampler, translator->context, -1);
        if (llama_vocab_is_eog(translator->vocab, token)) break;
        int32_t length = llama_token_to_piece(translator->vocab, token, piece, sizeof(piece), 0, false);
        if (length > 0) output.append(piece, static_cast<size_t>(length));
        ++produced;
        failed = llama_decode(translator->context, llama_batch_get_one(&token, 1)) != 0;
    }
    llama_sampler_free(sampler);
    if (cost != nullptr) *cost = Cost{needed, produced, promptMs, elapsedMs(began)};
    return !failed;
}

inline void release(Translator* translator) {
    {
        std::lock_guard<std::mutex> guard(translator->lock);
        llama_free(translator->context);
        llama_model_free(translator->model);
    }
    delete translator;
}

}  // namespace translater
