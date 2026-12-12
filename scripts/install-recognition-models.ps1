# Installs only the verified recognition models into the existing debug app's private files.
[CmdletBinding()]
param([string]$Serial)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$manifest = Get-Content (Join-Path $projectRoot 'config/recognition-model.json') -Raw | ConvertFrom-Json
$deviceArgs = @()
if ($Serial) { $deviceArgs = @('-s', $Serial) }
$modelRoot = Join-Path $projectRoot ".local/recognition-models/$($manifest.id)"
foreach ($file in $manifest.files) {
    $path = Join-Path $modelRoot $file.name
    if (!(Test-Path -LiteralPath $path) -or (Get-Item -LiteralPath $path).Length -ne $file.bytes -or
        (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $file.sha256) {
        throw "Run prepare-recognition-models.ps1 first: $($file.name) is not verified."
    }
}
# Stage outside the app, then use Android's debug-only run-as to copy into private storage.
& adb @deviceArgs push $modelRoot /data/local/tmp/
if ($LASTEXITCODE -ne 0) { throw 'Could not stage models on the phone.' }
$destination = "files/recognition-models/$($manifest.id)"
& adb @deviceArgs shell run-as com.translater.app mkdir -p $destination
if ($LASTEXITCODE -ne 0) { throw 'Install the development APK before provisioning models.' }
foreach ($file in $manifest.files) {
    & adb @deviceArgs shell run-as com.translater.app cp "/data/local/tmp/$($manifest.id)/$($file.name)" "$destination/$($file.name)"
    if ($LASTEXITCODE -ne 0) { throw "Could not install $($file.name) into app storage." }
}
Write-Output 'Speech models installed. The app verifies all hashes again before loading. No microphone was started.'
