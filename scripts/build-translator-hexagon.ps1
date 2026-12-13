# Build the app's translation library with llama.cpp's Hexagon NPU backend, and the phone-side bench
# beside it. Separate from build-translator.ps1 because this one cannot use the local
# NDK alone: the NPU-side library is compiled with Qualcomm's Hexagon SDK, which llama.cpp's own guide
# (docs/backend/snapdragon/README.md in the pinned source) takes from a Docker image.
# Output: .local/translator-runtime/bench/hexagon/translator_bench (arm64, runs on the phone's CPU and
#   calls the NPU) and libggml-htp-v75.so beside it (runs on the NPU; v75 is the S24's Hexagon version).
#   Also .local/translator-runtime/hexagon/libtranslater_llm.so, the app's JNI library with the backend,
#   and libggml-htp-v75.so beside it: Android sync copies both into the app (the second as an asset)
#   unless TRANSLATER_LLM=cpu.
# The smallest build that works: the same static llama.cpp configuration as the CPU build plus
#   GGML_HEXAGON, targets `llama` and `htp-v75` only, then the bench linked inside the container. The
#   guide's preset would also build OpenCL, every tool and four NPU libraries.
# Needs: Docker Desktop running, and build-translator.ps1 run once (it clones the pinned source).
# Usage: ./scripts/build-translator-hexagon.ps1
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$image = 'ghcr.io/snapdragon-toolchain/arm64-android:v0.7'
$dsp = 'v75'
$source = Join-Path $root '.local\vendor\llama.cpp'
if (-not (Test-Path $source)) { throw 'Pinned llama.cpp source not found; run scripts\build-translator.ps1 first' }
$output = Join-Path $root '.local\translator-runtime\bench\hexagon'
$library = Join-Path $root '.local\translator-runtime\hexagon'
New-Item -ItemType Directory -Force $output, $library | Out-Null

# One line for bash, joined with &&, so Windows line endings never reach the container.
$build = '/workspace/build-android-hexagon'
$clang = '$ANDROID_NDK_ROOT/toolchains/llvm/prebuilt/linux-x86_64/bin'
$steps = @(
    # Same flags as the CPU build in build-translator.ps1, so the CPU share of the work is like for like.
    # Each step is bracketed: a comma binds tighter than + in PowerShell.
    ("cmake -G Ninja -S /workspace -B $build" +
    ' -DCMAKE_TOOLCHAIN_FILE=$ANDROID_NDK_ROOT/build/cmake/android.toolchain.cmake' +
    ' -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-28 -DCMAKE_BUILD_TYPE=Release' +
    ' -DBUILD_SHARED_LIBS=OFF -DCMAKE_POSITION_INDEPENDENT_CODE=ON' +
    ' -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DGGML_LLAMAFILE=OFF -DGGML_CPU_ARM_ARCH=armv8.2-a+dotprod+i8mm' +
    ' -DLLAMA_CURL=OFF -DLLAMA_OPENSSL=OFF -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF' +
    ' -DLLAMA_BUILD_TOOLS=OFF -DLLAMA_BUILD_SERVER=OFF -DLLAMA_BUILD_COMMON=OFF' +
    ' -DGGML_HEXAGON=ON -DHEXAGON_SDK_ROOT=$HEXAGON_SDK_ROOT -DHEXAGON_TOOLS_ROOT=$HEXAGON_TOOLS_ROOT -DPREBUILT_LIB_DIR=android_aarch64'),
    "cmake --build $build --target llama htp-$dsp -j 4",
    # libggml-hexagon.a carries the FastRPC stub; -ldl is for the phone's libcdsprpc.so, opened at run time.
    ("$clang/aarch64-linux-android28-clang++ -fPIC -O2 -std=c++17 -I/workspace/include -I/workspace/ggml/include" +
    " /translate/translator_bench.cpp -Wl,--start-group `$(find $build -name '*.a') -Wl,--end-group" +
    ' -static-libstdc++ -llog -ldl -lm -Wl,-z,max-page-size=16384 -Wl,--gc-sections -o /out/translator_bench'),
    "$clang/llvm-strip --strip-unneeded /out/translator_bench",
    ("$clang/aarch64-linux-android28-clang++ -shared -fPIC -O2 -std=c++17 -I/workspace/include -I/workspace/ggml/include" +
    " /translate/translator_jni.cpp -Wl,--start-group `$(find $build -name '*.a') -Wl,--end-group" +
    ' -static-libstdc++ -llog -ldl -lm -Wl,-z,max-page-size=16384 -Wl,--gc-sections -o /library/libtranslater_llm.so'),
    "$clang/llvm-strip --strip-unneeded /library/libtranslater_llm.so",
    "cp $build/ggml/src/ggml-hexagon/libggml-htp-$dsp.so /out/",
    "cp $build/ggml/src/ggml-hexagon/libggml-htp-$dsp.so /library/"
) -join ' && '

# Native tools write progress to stderr; failure is judged by the exit code.
$ErrorActionPreference = 'Continue'
docker run --rm --platform linux/amd64 --volume "${source}:/workspace" --volume "$(Join-Path $root 'native\translate'):/translate:ro" `
    --volume "${output}:/out" --volume "${library}:/library" --workdir /workspace $image bash -c $steps
if ($LASTEXITCODE -ne 0) { throw 'Hexagon build failed' }
Get-ChildItem $output, $library | ForEach-Object { "built $($_.FullName) ($([math]::Round($_.Length / 1KB)) KB)" }
