# Build the offline translator runtime for the S24: llama.cpp (pinned release) as static arm64 libraries,
# linked with the JNI bridge in native/translate into one shared library.
# Output: .local/translator-runtime/arm64-v8a/libtranslater_llm.so, copied into the app by Android sync.
# Needs: Android NDK 27.1, the SDK's CMake 3.22.1 (with ninja), and git.
# Usage: ./scripts/build-translator.ps1
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$tag = 'b10948'
$source = Join-Path $root '.local\vendor\llama.cpp'
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$ndk = "$sdk\ndk\27.1.12297006"
$toolchain = "$ndk\toolchains\llvm\prebuilt\windows-x86_64\bin"
if (-not (Test-Path $toolchain)) { throw "Android NDK 27.1.12297006 not found under $sdk" }
$env:PATH = "$sdk\cmake\3.22.1\bin;$env:PATH"

if (-not (Test-Path $source)) {
    git clone --depth 1 --branch $tag https://github.com/ggml-org/llama.cpp.git $source
    if ($LASTEXITCODE -ne 0) { throw 'Clone failed' }
}
$build = Join-Path $source 'build-android'
# Native tools write progress to stderr; failure is judged by exit codes below.
$ErrorActionPreference = 'Continue'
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
    '-DLLAMA_BUILD_TOOLS=OFF', '-DLLAMA_BUILD_SERVER=OFF', '-DLLAMA_BUILD_COMMON=OFF')
cmake @configure
if ($LASTEXITCODE -ne 0) { throw 'llama.cpp configure failed' }
cmake --build $build --target llama -j 4
if ($LASTEXITCODE -ne 0) { throw 'llama.cpp build failed' }

$archives = @(Get-ChildItem $build -Recurse -Filter '*.a' | ForEach-Object { $_.FullName })
$output = Join-Path $root '.local\translator-runtime\arm64-v8a'
New-Item -ItemType Directory -Force $output | Out-Null
$library = Join-Path $output 'libtranslater_llm.so'
$arguments = @('-shared', '-fPIC', '-O2', '-std=c++17',
    "-I$source\include", "-I$source\ggml\include",
    (Join-Path $root 'native\translate\translator_jni.cpp'),
    '-Wl,--start-group') + $archives + @('-Wl,--end-group',
    '-static-libstdc++', '-llog', '-lm', '-Wl,-z,max-page-size=16384', '-Wl,--gc-sections',
    '-o', $library)
& "$toolchain\aarch64-linux-android28-clang++.cmd" @arguments
if ($LASTEXITCODE -ne 0) { throw 'JNI bridge link failed' }
& "$toolchain\llvm-strip.exe" --strip-unneeded $library
"built $library ($([math]::Round((Get-Item $library).Length / 1KB)) KB)"
