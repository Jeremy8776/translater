# Reproduce the official Android runtime; no source build or third-party Maven artifact.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$runtimeRoot = Join-Path $projectRoot '.local/recognition-runtime'
New-Item -ItemType Directory -Force $runtimeRoot | Out-Null
$target = Join-Path $runtimeRoot 'sherpa-onnx-2.0.2.aar'
$expected = 'cb73564809268c8b96bf98f1a32b0b3b611e01d028d22f10beb57ef55418c0cb'
if (!(Test-Path -LiteralPath $target) -or (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $expected) {
    $partial = "$target.partial"
    Invoke-WebRequest 'https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.2/sherpa-onnx-static-link-onnxruntime-2.0.2.aar' -OutFile $partial
    if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $expected) { throw 'Runtime checksum mismatch' }
    Move-Item -LiteralPath $partial -Destination $target -Force
}
Write-Output "Verified runtime: $target"
