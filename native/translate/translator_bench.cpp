// Phone-side translation bench: runs the app's own translation code (translator_core.h) from an adb
// shell, so a CPU build and a GPU build can be timed on the same prompts without installing the app.
// Driven by scripts/translator-device-bench.ps1.
//
// Usage: translator_bench <model.gguf> <prompts.txt> <threads> <gpuLayers> [passes]
// prompts.txt holds one prompt per line, UTF-8, with a literal \n for each newline inside a prompt.
// Output is tab-separated, one row per prompt and pass, then a summary row; the translation is printed
// so two backends can be compared word for word, since a GPU kernel can be fast and wrong.
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <string>
#include <vector>

#include "translator_core.h"

namespace {

std::string unescape(const std::string& line) {
    std::string value;
    for (size_t i = 0; i < line.size(); ++i) {
        if (line[i] == '\\' && i + 1 < line.size() && line[i + 1] == 'n') { value += '\n'; ++i; }
        else if (line[i] != '\r') value += line[i];
    }
    return value;
}

double median(std::vector<double> values) {
    if (values.empty()) return 0;
    std::sort(values.begin(), values.end());
    return values[values.size() / 2];
}

}  // namespace

int main(int argc, char** argv) {
    if (argc < 5) { std::fprintf(stderr, "usage: translator_bench model prompts threads gpuLayers [passes]\n"); return 2; }
    int threads = std::atoi(argv[3]);
    int gpuLayers = std::atoi(argv[4]);
    int passes = argc > 5 ? std::atoi(argv[5]) : 1;

    std::vector<std::string> prompts;
    std::ifstream file(argv[2]);
    for (std::string line; std::getline(file, line);) if (!line.empty() && line != "\r") prompts.push_back(unescape(line));
    if (prompts.empty()) { std::fprintf(stderr, "no prompts in %s\n", argv[2]); return 2; }

    auto began = std::chrono::steady_clock::now();
    // 1024 and 256 are the app's context size and output limit (LlmTranslatorModule).
    translater::Translator* translator = translater::load(argv[1], threads, 1024, gpuLayers);
    if (translator == nullptr) { std::fprintf(stderr, "model did not load\n"); return 1; }
    std::printf("load\t%.0f ms\tthreads %d\tgpuLayers %d\n", translater::elapsedMs(began), threads, gpuLayers);
    std::printf("pass\tline\tprompt_tokens\tprompt_ms\toutput_tokens\toutput_ms\ttotal_ms\ttranslation\n");

    std::vector<double> totals, promptRates, outputRates;
    int fewestThreads = threads, mostThreads = 0;
    for (int pass = 1; pass <= passes; ++pass) {
        for (size_t index = 0; index < prompts.size(); ++index) {
            std::string output;
            translater::Cost cost;
            if (!translater::translate(translator, prompts[index], 256, output, &cost)) {
                std::printf("%d\t%zu\tFAILED\n", pass, index + 1);
                continue;
            }
            std::replace(output.begin(), output.end(), '\n', ' ');
            std::printf("%d\t%zu\t%d\t%.0f\t%d\t%.0f\t%.0f\t%s\n", pass, index + 1, cost.promptTokens, cost.promptMs,
                cost.outputTokens, cost.outputMs, cost.promptMs + cost.outputMs, output.c_str());
            std::fflush(stdout);
            // threadsFor may use fewer threads than asked when the bench runs under taskset.
            fewestThreads = std::min(fewestThreads, cost.threads);
            mostThreads = std::max(mostThreads, cost.threads);
            totals.push_back(cost.promptMs + cost.outputMs);
            if (cost.promptMs > 0) promptRates.push_back(cost.promptTokens * 1000.0 / cost.promptMs);
            if (cost.outputMs > 0 && cost.outputTokens > 0) outputRates.push_back(cost.outputTokens * 1000.0 / cost.outputMs);
        }
    }
    std::printf("summary\tlines %zu\tmedian_total_ms %.0f\tworst_total_ms %.0f\tmedian_prompt_tok_s %.1f\tmedian_output_tok_s %.1f\tthreads_used %d-%d\n",
        totals.size(), median(totals), totals.empty() ? 0 : *std::max_element(totals.begin(), totals.end()),
        median(promptRates), median(outputRates), fewestThreads, mostThreads);
    translater::release(translator);
    return 0;
}
