# Build the offline translator runtime for the S24: llama.cpp (pinned release) as static arm64 libraries,
# linked with the JNI bridge in native/translate into one shared library, plus the phone-side bench.
# Output, CPU (what the app ships): .local/translator-runtime/arm64-v8a/libtranslater_llm.so, copied into
#   the app by Android sync, and .local/translator-runtime/bench/cpu/translator_bench.
# Output, -OpenCL (Adreno GPU, bench candidate only, never copied into the app):
#   .local/translator-runtime/opencl/libtranslater_llm.so and .local/translator-runtime/bench/opencl/translator_bench.
# Needs: Android NDK 27.1, the SDK's CMake 3.22.1 (with ninja), and git. -OpenCL also needs python, and
#   the phone on adb once, because it links against the phone's own /vendor/lib64/libOpenCL.so.
#   -GenericKernels builds it without the Adreno-tuned kernels, to tell a kernel fault from a driver one
#   (bench\opencl-generic).
# Usage: ./scripts/build-translator.ps1 [-OpenCL [-GenericKernels]]
param([switch]$OpenCL, [switch]$GenericKernels)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$tag = 'b10948'
$openClHeadersTag = 'v2025.07.22'
$source = Join-Path $root '.local\vendor\llama.cpp'
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$ndk = "$sdk\ndk\27.1.12297006"
$toolchain = "$ndk\toolchains\llvm\prebuilt\windows-x86_64\bin"
if (-not (Test-Path $toolchain)) { throw "Android NDK 27.1.12297006 not found under $sdk" }
$env:PATH = "$sdk\cmake\3.22.1\bin;$env:PATH"

# Native tools write progress to stderr; failure is judged by exit codes below.
$ErrorActionPreference = 'Continue'
if (-not (Test-Path $source)) {
    git clone --depth 1 --branch $tag https://github.com/ggml-org/llama.cpp.git $source
    if ($LASTEXITCODE -ne 0) { throw 'Clone failed' }
}

$variant = if (-not $OpenCL) { 'cpu' } elseif ($GenericKernels) { 'opencl-generic' } else { 'opencl' }
$build = Join-Path $source $(if ($OpenCL) { "build-android-$variant" } else { 'build-android' })
$backend = @()
$backendLink = @()
if ($OpenCL) {
    # Khronos headers are fetched; the library is the phone's own, so the build links what will run.
    $openClRoot = Join-Path $root '.local\vendor\opencl'
    $headers = Join-Path $openClRoot 'OpenCL-Headers'
    $phoneLibrary = Join-Path $openClRoot 'lib\libOpenCL.so'
    if (-not (Test-Path $headers)) {
        git clone --depth 1 --branch $openClHeadersTag https://github.com/KhronosGroup/OpenCL-Headers.git $headers
        if ($LASTEXITCODE -ne 0) { throw 'OpenCL headers clone failed' }
    }
    if (-not (Test-Path $phoneLibrary)) {
        New-Item -ItemType Directory -Force (Split-Path $phoneLibrary) | Out-Null
        adb pull /vendor/lib64/libOpenCL.so $phoneLibrary
        if ($LASTEXITCODE -ne 0) { throw 'Could not pull /vendor/lib64/libOpenCL.so; connect the phone over adb' }
    }
    $backend = @('-DGGML_OPENCL=ON', '-DGGML_OPENCL_EMBED_KERNELS=ON', "-DGGML_OPENCL_USE_ADRENO_KERNELS=$(if ($GenericKernels) { 'OFF' } else { 'ON' })",
        "-DOpenCL_INCLUDE_DIR=$($headers -replace '\\', '/')", "-DOpenCL_LIBRARY=$($phoneLibrary -replace '\\', '/')")
    $backendLink = @($phoneLibrary)
}

# Quoted: PowerShell would otherwise split "armv8.2-a+dotprod+i8mm" at the dot.
$configure = @(
    '-G', 'Ninja', '-S', $source, '-B', $build,
    "-DCMAKE_TOOLCHAIN_FILE=$ndk\build\cmake\android.toolchain.cmake",
    '-DANDROID_ABI=arm64-v8a', '-DANDROID_PLATFORM=android-28', '-DCMAKE_BUILD_TYPE=Release',
    '-DBUILD_SHARED_LIBS=OFF', '-DCMAKE_POSITION_INDEPENDENT_CODE=ON',
    '-DGGML_NATIVE=OFF', '-DGGML_OPENMP=OFF', '-DGGML_LLAMAFILE=OFF',
    # The S24's Snapdragon 8 Gen 3 cores support dot-product and int8 matrix-multiply extensions.
    '-DGGML_CPU_ARM_ARCH=armv8.2-a+dotprod+i8mm',
    '-DLLAMA_CURL=OFF', '-DLLAMA_OPENSSL=OFF', '-DLLAMA_BUILD_TESTS=OFF', '-DLLAMA_BUILD_EXAMPLES=OFF',
    '-DLLAMA_BUILD_TOOLS=OFF', '-DLLAMA_BUILD_SERVER=OFF', '-DLLAMA_BUILD_COMMON=OFF') + $backend
cmake @configure
if ($LASTEXITCODE -ne 0) { throw 'llama.cpp configure failed' }
cmake --build $build --target llama -j 4
if ($LASTEXITCODE -ne 0) { throw 'llama.cpp build failed' }

$archives = @(Get-ChildItem $build -Recurse -Filter '*.a' | ForEach-Object { $_.FullName })
$runtime = Join-Path $root '.local\translator-runtime'
$output = if ($OpenCL) { Join-Path $runtime $variant } else { Join-Path $runtime 'arm64-v8a' }
$benchOutput = Join-Path $runtime "bench\$variant"
New-Item -ItemType Directory -Force $output, $benchOutput | Out-Null
$common = @('-fPIC', '-O2', '-std=c++17', "-I$source\include", "-I$source\ggml\include")
$link = @('-Wl,--start-group') + $archives + @('-Wl,--end-group') + $backendLink +
    @('-static-libstdc++', '-llog', '-lm', '-Wl,-z,max-page-size=16384', '-Wl,--gc-sections')

$library = Join-Path $output 'libtranslater_llm.so'
& "$toolchain\aarch64-linux-android28-clang++.cmd" @(@('-shared') + $common +
    @((Join-Path $root 'native\translate\translator_jni.cpp')) + $link + @('-o', $library))
if ($LASTEXITCODE -ne 0) { throw 'JNI bridge link failed' }
& "$toolchain\llvm-strip.exe" --strip-unneeded $library

$bench = Join-Path $benchOutput 'translator_bench'
& "$toolchain\aarch64-linux-android28-clang++.cmd" @($common +
    @((Join-Path $root 'native\translate\translator_bench.cpp')) + $link + @('-o', $bench))
if ($LASTEXITCODE -ne 0) { throw 'Bench link failed' }
& "$toolchain\llvm-strip.exe" --strip-unneeded $bench

"built $library ($([math]::Round((Get-Item $library).Length / 1KB)) KB)"
"built $bench ($([math]::Round((Get-Item $bench).Length / 1KB)) KB)"
