# Build the own-voice echo canceller for the S24: WebRTC audio processing (AEC3) from the pinned
# freedesktop release, linked statically with the JNI bridge in native/echo into one shared library.
# Output: .local/echo-runtime/arm64-v8a/libtranslater_echo.so, copied into the app by Android sync.
# Needs: Android NDK 27.1, the SDK's CMake 3.22.1 (for ninja), git, and python with meson (pip install meson).
# Usage: ./scripts/build-echo-canceller.ps1
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$tag = 'v2.1'
$source = Join-Path $root '.local\vendor\webrtc-audio-processing'
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$toolchain = "$sdk\ndk\27.1.12297006\toolchains\llvm\prebuilt\windows-x86_64\bin"
if (-not (Test-Path $toolchain)) { throw "Android NDK 27.1.12297006 not found under $sdk" }
$env:PATH = "$sdk\cmake\3.22.1\bin;$env:PATH"

if (-not (Test-Path $source)) {
    git clone --depth 1 --branch $tag https://gitlab.freedesktop.org/pulseaudio/webrtc-audio-processing.git $source
    if ($LASTEXITCODE -ne 0) { throw 'Clone failed' }
}
$build = Join-Path $source 'build-android'
if (-not (Test-Path (Join-Path $build 'build.ninja'))) {
    $forward = $toolchain -replace '\\', '/'
    @"
[binaries]
c = '$forward/aarch64-linux-android26-clang.cmd'
cpp = '$forward/aarch64-linux-android26-clang++.cmd'
ar = '$forward/llvm-ar.exe'
strip = '$forward/llvm-strip.exe'

[host_machine]
system = 'android'
cpu_family = 'aarch64'
cpu = 'armv8'
endian = 'little'
"@ | Set-Content -Encoding ascii (Join-Path $source 'android-arm64.ini')
    Push-Location $source
    try {
        python -m mesonbuild.mesonmain setup build-android --cross-file android-arm64.ini --buildtype=release -Ddefault_library=static -Db_staticpic=true
        if ($LASTEXITCODE -ne 0) { throw 'meson setup failed' }
    } finally { Pop-Location }
}
ninja -C $build
if ($LASTEXITCODE -ne 0) { throw 'WebRTC audio processing build failed' }

$abseil = Get-ChildItem (Join-Path $source 'subprojects') -Directory | Where-Object Name -like 'abseil-cpp-*' | Select-Object -First 1
$archives = @(Get-ChildItem $build -Recurse -Filter '*.a' | Where-Object { $_.FullName -notmatch '\\examples\\' } | ForEach-Object { $_.FullName })
$output = Join-Path $root '.local\echo-runtime\arm64-v8a'
New-Item -ItemType Directory -Force $output | Out-Null
$library = Join-Path $output 'libtranslater_echo.so'
$flags = @('-DWEBRTC_POSIX', '-DWEBRTC_LINUX', '-DWEBRTC_ANDROID', '-DWEBRTC_ARCH_ARM64', '-DWEBRTC_HAS_NEON', '-DWEBRTC_APM_DEBUG_DUMP=0', '-DNDEBUG')
# --start-group lets the static archives resolve each other in any order; libc++ is linked statically
# so this library does not depend on the app's shared C++ runtime version.
# The compiler writes warnings and errors to stderr; failure is judged by its exit code, so stderr must
# not abort the script before the diagnostics are shown.
$ErrorActionPreference = 'Continue'
# Linker flags are quoted: PowerShell would otherwise split "-Wl,a,b" into an array.
$arguments = @('-shared', '-fPIC', '-O2', '-std=c++17') + $flags + @(
    "-I$source", "-I$source\webrtc", "-I$($abseil.FullName)",
    (Join-Path $root 'native\echo\echo_canceller_jni.cpp'),
    '-Wl,--start-group') + $archives + @('-Wl,--end-group',
    '-static-libstdc++', '-llog', '-lm', '-Wl,-z,max-page-size=16384', '-Wl,--gc-sections',
    '-o', $library)
& "$toolchain\aarch64-linux-android26-clang++.cmd" @arguments
if ($LASTEXITCODE -ne 0) { throw 'JNI bridge link failed' }
& "$toolchain\llvm-strip.exe" --strip-unneeded $library
"built $library ($([math]::Round((Get-Item $library).Length / 1KB)) KB)"
