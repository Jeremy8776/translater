# Downloads only the pinned recognition files, retaining partial transfers for retry.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$manifest = Get-Content (Join-Path $projectRoot 'config/recognition-model.json') -Raw | ConvertFrom-Json
$modelRoot = Join-Path $projectRoot ".local/recognition-models/$($manifest.id)"
New-Item -ItemType Directory -Force $modelRoot | Out-Null
foreach ($file in $manifest.files) {
    if ($file.name -notmatch '^[a-zA-Z0-9][a-zA-Z0-9._-]*$') { throw 'Invalid model filename' }
    $target = Join-Path $modelRoot $file.name
    if ((Test-Path -LiteralPath $target) -and (Get-Item -LiteralPath $target).Length -eq $file.bytes -and
        (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -eq $file.sha256) { continue }
    $partial = "$target.partial"
    & curl.exe --fail --location --retry 3 --connect-timeout 30 --max-time 900 --continue-at - --output $partial ($manifest.baseUrl + $file.name)
    if ($LASTEXITCODE -ne 0) { throw "Transfer interrupted for $($file.name). Run again to resume." }
    if ((Get-Item -LiteralPath $partial).Length -ne $file.bytes -or
        (Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $file.sha256) {
        throw "Integrity check failed for $($file.name). Partial retained for inspection."
    }
    Move-Item -LiteralPath $partial -Destination $target -Force
}
Write-Output "Verified model set: $modelRoot"
