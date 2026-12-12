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
# Usage: ./scripts/translator-device-bench.ps1 [-Conversation family-zh] [-Passes 2] [-Threads 4] [-Backends cpu,opencl]
param(
    [string]$Conversation = 'family-zh',
    [int]$Passes = 2,
    [int]$Threads = 4,
    [string[]]$Backends = @('cpu', 'opencl')
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$remote = '/data/local/tmp/translater-bench'
$manifest = Get-Content (Join-Path $root 'config\translation-model.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$modelName = $manifest.files[0].name
$model = Get-ChildItem (Join-Path $root '.local\candidate-models') -Recurse -Filter $modelName | Select-Object -First 1
if (-not $model -or $model.Length -ne $manifest.files[0].bytes) { throw "$modelName not found complete under .local\candidate-models" }

# The instruction is read from the Java that owns it, escapes and all (the bench turns \n into newlines).
# It also keeps Chinese out of this file, which Windows PowerShell 5.1 would misread without a byte order mark.
$java = Get-Content (Join-Path $root 'native\translate\TranslationPrompt.java') -Raw -Encoding UTF8
if ($java -notmatch '\+ "([^"]+)" \+ plain\(text\)') { throw 'Chinese-to-English instruction not found in TranslationPrompt.java' }
$instruction = $Matches[1]
$lines = Import-Csv (Join-Path $root "config\test-conversations\$Conversation.tsv") -Delimiter "`t" -Encoding UTF8
$results = Join-Path $root '.local\bench\translator-device'
New-Item -ItemType Directory -Force $results | Out-Null
$prompts = Join-Path $results "$Conversation.prompts.txt"
# No byte order mark: the bench would read it as part of the first prompt.
[IO.File]::WriteAllLines($prompts, [string[]]@($lines | ForEach-Object { $instruction + $_.text }), (New-Object Text.UTF8Encoding $false))

$ErrorActionPreference = 'Continue'
adb shell "mkdir -p $remote"
adb push $prompts "$remote/prompts.txt" | Out-Null
$onPhone = (adb shell "stat -c %s $remote/$modelName 2>/dev/null") -join ''
if ($onPhone.Trim() -ne "$($model.Length)") { adb push $model.FullName "$remote/$modelName" }

$stamp = Get-Date -Format 'yyyy-MM-dd-HHmm'
foreach ($backend in $Backends) {
    $binary = Join-Path $root ".local\translator-runtime\bench\$backend\translator_bench"
    if (-not (Test-Path $binary)) { "skipped ${backend}: $binary is not built"; continue }
    adb push $binary "$remote/bench-$backend" | Out-Null
    adb shell "chmod 755 $remote/bench-$backend"
    $layers = if ($backend -eq 'cpu') { 0 } else { 99 }
    $thermal = (adb shell 'dumpsys thermalservice | grep -m1 Thermal.Status') -join ''
    $saved = Join-Path $results "$stamp-$Conversation-$backend.tsv"
    # The vendor directory holds the phone's OpenCL library; the CPU binary ignores it.
    adb shell "cd $remote && LD_LIBRARY_PATH=/vendor/lib64 ./bench-$backend $modelName prompts.txt $Threads $layers $Passes 2>$remote/$backend.log" |
        Out-File $saved -Encoding utf8
    "$backend, $($thermal.Trim()) before: $((Get-Content $saved -Encoding UTF8 | Select-String '^(load|summary)') -join ' | ')"
    "  rows in $saved; backend log on the phone at $remote/$backend.log"
}
