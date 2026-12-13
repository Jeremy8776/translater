# Time Hy-MT2 on the phone, CPU against a GPU or NPU backend, with the app's own translation code.
# Pushes the bench binaries (scripts/build-translator.ps1, then -OpenCL), the model and the prompts to
# /data/local/tmp/translater-bench, runs each backend from an adb shell, and saves the rows under
# .local/bench/translator-device. The app is not involved and nothing in it changes.
#
# Prompts are the Chinese lines of a scripted conversation behind the app's Chinese-to-English
# instruction, without earlier lines as context and without the Henan rewrite (TranslationPrompt.java
# owns both); that is enough to compare backends, not to score translation.
# Read the result two ways: the summary rows for speed, and the translations side by side, because a
# backend that is faster and translates differently has not passed.
# -Model names another GGUF file under .local\candidate-models (a Q4_0 requantise, say); without it the
# shipped model of config\translation-model.json is used. -Environment adds variables to the run, for
# backend switches such as GGML_HEXAGON_VERBOSE=1.
# -Prepared runs the prompts scripts/context-leak-bench.mjs wrote for -Conversation (the app's context
# prompt and its retry, two per line) instead of building context-free ones here.
# The hexagon backend (build-translator-hexagon.ps1) also pushes the NPU-side libraries beside the bench
# and points ADSP_LIBRARY_PATH at them, which is where the phone's DSP loader looks.
# Usage: ./scripts/translator-device-bench.ps1 [-Conversation family-zh] [-Passes 2] [-Threads 4]
#   [-Backends cpu,opencl,hexagon] [-Model Hy-MT2-1.8B-Q4_0.gguf] [-Environment 'NAME=value ...'] [-Prepared]
param(
    [string]$Conversation = 'family-zh',
    [int]$Passes = 2,
    [int]$Threads = 4,
    [string[]]$Backends = @('cpu', 'opencl'),
    [string]$Model = '',
    [string]$Environment = '',
    [switch]$Prepared
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$remote = '/data/local/tmp/translater-bench'
$manifest = Get-Content (Join-Path $root 'config\translation-model.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$modelName = if ($Model) { $Model } else { $manifest.files[0].name }
$modelFile = Get-ChildItem (Join-Path $root '.local\candidate-models') -Recurse -Filter $modelName | Select-Object -First 1
if (-not $modelFile) { throw "$modelName not found under .local\candidate-models" }
if (-not $Model -and $modelFile.Length -ne $manifest.files[0].bytes) { throw "$modelName is incomplete" }
# Rows are saved per model, so a Q4_0 run does not overwrite a Q4_K_M one.
$modelTag = if ($modelName -match '-(Q[0-9][^.]*)\.gguf$') { $Matches[1].ToLower() } else { [IO.Path]::GetFileNameWithoutExtension($modelName) }

$results = Join-Path $root '.local\bench\translator-device'
New-Item -ItemType Directory -Force $results | Out-Null
$prompts = Join-Path $results "$Conversation.prompts.txt"
if ($Prepared) {
    if (-not (Test-Path $prompts)) { throw "$prompts not found; run scripts/context-leak-bench.mjs prepare $Conversation" }
} else {
    # The instruction is read from the Java that owns it, escapes and all (the bench turns \n into newlines).
    # It also keeps Chinese out of this file, which Windows PowerShell 5.1 would misread without a byte order mark.
    $java = Get-Content (Join-Path $root 'native\translate\TranslationPrompt.java') -Raw -Encoding UTF8
    if ($java -notmatch '\+ "([^"]+)" \+ plain\(text\)') { throw 'Chinese-to-English instruction not found in TranslationPrompt.java' }
    $instruction = $Matches[1]
    $lines = Import-Csv (Join-Path $root "config\test-conversations\$Conversation.tsv") -Delimiter "`t" -Encoding UTF8
    # No byte order mark: the bench would read it as part of the first prompt.
    [IO.File]::WriteAllLines($prompts, [string[]]@($lines | ForEach-Object { $instruction + $_.text }), (New-Object Text.UTF8Encoding $false))
}

$ErrorActionPreference = 'Continue'
adb shell "mkdir -p $remote"
adb push $prompts "$remote/prompts.txt" | Out-Null
$onPhone = (adb shell "stat -c %s $remote/$modelName 2>/dev/null") -join ''
if ($onPhone.Trim() -ne "$($modelFile.Length)") { adb push $modelFile.FullName "$remote/$modelName" }

$stamp = Get-Date -Format 'yyyy-MM-dd-HHmm'
foreach ($backend in $Backends) {
    $binary = Join-Path $root ".local\translator-runtime\bench\$backend\translator_bench"
    if (-not (Test-Path $binary)) { "skipped ${backend}: $binary is not built"; continue }
    adb push $binary "$remote/bench-$backend" | Out-Null
    adb shell "chmod 755 $remote/bench-$backend"
    $layers = if ($backend -eq 'cpu') { 0 } else { 99 }
    $thermal = (adb shell 'dumpsys thermalservice | grep -m1 Thermal.Status') -join ''
    $saved = Join-Path $results "$stamp-$Conversation-$modelTag-$backend.tsv"
    # The vendor directory holds the phone's OpenCL and DSP call libraries; the CPU binary ignores it.
    $variables = "LD_LIBRARY_PATH=/vendor/lib64 $Environment"
    if ($backend -eq 'hexagon') {
        Get-ChildItem (Split-Path $binary) -Filter 'libggml-htp-*.so' | ForEach-Object { adb push $_.FullName "$remote/$($_.Name)" | Out-Null }
        $variables = "ADSP_LIBRARY_PATH=$remote $variables"
    }
    adb shell "cd $remote && $variables ./bench-$backend $modelName prompts.txt $Threads $layers $Passes 2>$remote/$backend.log" |
        Out-File $saved -Encoding utf8
    "$backend, $($thermal.Trim()) before: $((Get-Content $saved -Encoding UTF8 | Select-String '^(load|summary)') -join ' | ')"
    "  rows in $saved; backend log on the phone at $remote/$backend.log"
}
