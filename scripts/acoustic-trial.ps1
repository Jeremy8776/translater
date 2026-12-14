# Acoustic trial: play a generated conversation through this computer's speakers into the phone.
# Sets microphone processing and replay recording in the app over adb, runs hands-free, then
# restores recording off, pulls the recording and scores raw finals and screen entries.
# -Reactive plays one line at a time and waits until the phone has spoken its translation, as people do
# with an interpreter; the actual start times are written to NAME-reactive.tsv and scored against.
# Usage: ./scripts/acoustic-trial.ps1 -Conversation family-clean -Processing 'App echo cancellation' [-Reactive]
# -Processing is the label shown in Settings > Developer tools > Microphone processing on the installed build.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Conversation,
    [Parameter(Mandatory)][string]$Processing,
    [string]$Label = '',
    [switch]$Reactive,
    # Swap the language pair before starting and back afterwards, to test the other direction (Listen English to Chinese).
    [switch]$Swap,
    # Conversation mode to start in. Listen (the app's opening mode) never plays on the phone speaker;
    # face plays translations aloud, which echo tests need. The app does not save the mode.
    [ValidateSet('listen', 'face')][string]$Mode = 'listen',
    # Only put the app back on its everyday microphone setting with recording off, then exit.
    [switch]$Restore
)
# Every trial ends on this setting, so a normal conversation never replays a test recording afterwards.
$everyday = 'App echo cancellation'
# adb writes ordinary progress to stderr, so native stderr must not abort the run; failures throw explicitly.
$ErrorActionPreference = 'Continue'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Set-Location $root
$env:PYTHONIOENCODING = 'utf-8'
$audio = Join-Path $root ".local\test-conversations\$Conversation-24k.wav"
if (-not (Test-Path $audio)) { throw "Generate $Conversation first with scripts/make-test-conversation.py" }

function Elements {
    # A failed dump leaves the previous file in place, which once made the script read a stale screen.
    adb shell rm -f /sdcard/ui.xml
    adb shell uiautomator dump /sdcard/ui.xml 2>&1 | Out-Null
    $xml = (adb shell cat /sdcard/ui.xml) -join ''
    [regex]::Matches($xml, '(?:text|content-desc)="([^"]+)"[^>]*?checkable="(\w+)" checked="(\w+)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"') | ForEach-Object {
        [pscustomobject]@{ Label = $_.Groups[1].Value; Checkable = $_.Groups[2].Value; Checked = $_.Groups[3].Value
            X = [int](([int]$_.Groups[4].Value + [int]$_.Groups[6].Value) / 2); Y1 = [int]$_.Groups[5].Value; Y2 = [int]$_.Groups[7].Value }
    }
}
function Visible($pattern) { Elements | Where-Object { $_.Label -match $pattern -and $_.Y2 -gt $_.Y1 -and $_.Y1 -gt 650 -and $_.Y2 -lt 2950 } | Select-Object -First 1 }
function Tap($element) { adb shell input tap $element.X ([int](($element.Y1 + $element.Y2) / 2)); Start-Sleep -Milliseconds 1200 }
function Configure($wantedProcessing, $record) {
    $open = Elements | Where-Object Label -eq 'Open settings' | Select-Object -First 1
    if (-not $open) { throw 'Home screen not found' }
    Tap $open
    # Settings grows as packs are added; scroll until Developer tools is really on screen, since tapping a
    # clipped element silently did nothing and a trial then ran on the wrong microphone setting.
    $tools = $null
    for ($i = 0; $i -lt 6 -and -not $tools; $i++) { $tools = Visible '^Developer tools$'; if (-not $tools) { adb shell input swipe 720 2400 720 1400 300; Start-Sleep -Milliseconds 700 } }
    if (-not $tools) { throw 'Developer tools not found in Settings' }
    Tap $tools
    adb shell input swipe 720 2500 720 1300 300; Start-Sleep -Milliseconds 900
    $button = $null
    for ($i = 0; $i -lt 6 -and -not $button; $i++) { $button = Visible '^Processing: '; if (-not $button) { adb shell input swipe 720 1200 720 1700 300; Start-Sleep -Milliseconds 700 } }
    for ($i = 0; $i -lt 6 -and $button -and $button.Label -ne "Processing: $wantedProcessing"; $i++) { Tap $button; $button = Visible '^Processing: ' }
    if (-not $button -or $button.Label -ne "Processing: $wantedProcessing") { throw "Could not select microphone processing '$wantedProcessing'" }
    $switch = Elements | Where-Object { $_.Label -eq 'Save audio for replay testing' -and $_.Checkable -eq 'true' } | Select-Object -First 1
    if ($switch -and $switch.Checked -ne $record) { Tap $switch; $switch = Elements | Where-Object { $_.Label -eq 'Save audio for replay testing' -and $_.Checkable -eq 'true' } | Select-Object -First 1 }
    Tap (Elements | Where-Object Label -eq 'Close settings' | Select-Object -First 1)
    return "$($button.Label); save audio $($switch.Checked)"
}
# Content-free timing lines from the app: one per finished translation and one per finished playback.
function Timing {
    $log = adb logcat -d -s ReactNativeJS:*
    [pscustomobject]@{ Spoken = @($log | Select-String 'speech for').Count; Translated = @($log | Select-String 'translation (complete|failed)').Count }
}
# Settled when something new was spoken, everything translated has been spoken, and 1.5 s pass with no change.
function Wait-ForTranslation($before) {
    $deadline = (Get-Date).AddSeconds(15); $last = $before; $changed = Get-Date
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 400
        $now = Timing
        if ($now.Spoken -ne $last.Spoken -or $now.Translated -ne $last.Translated) { $last = $now; $changed = Get-Date }
        if ($now.Spoken -gt $before.Spoken -and $now.Spoken -ge $now.Translated -and ((Get-Date) - $changed).TotalMilliseconds -ge 1500) { return $true }
    }
    return $false
}
$scoreScript = $Conversation

$outputs = (adb shell dumpsys audio | Select-String -Pattern 'Devices: ' | Select-Object -First 1).Line.Trim()
"trial $Conversation / $Processing $Label   phone outputs: $outputs"
# A sleeping or locked screen hides the app from uiautomator. Wake it and dismiss a swipe lock; a
# PIN or biometric lock stays in place and must be unlocked by hand.
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard 2>&1 | Out-Null
Start-Sleep -Seconds 1
if ((adb shell dumpsys window | Select-String 'isKeyguardShowing=true')) { throw 'Unlock the phone, then rerun the trial' }
adb shell am force-stop com.translater.app
adb shell monkey -p com.translater.app -c android.intent.category.LAUNCHER 1 2>&1 | Out-Null
Start-Sleep -Seconds 5
if ($Restore) {
    "restored: $(Configure $everyday 'false')"
    adb shell am force-stop com.translater.app
    return
}
Configure $Processing 'true'
if ($Swap) {
    $swapButton = Elements | Where-Object Label -eq 'Swap languages' | Select-Object -First 1
    if (-not $swapButton) { throw 'Swap languages not found' }
    Tap $swapButton
}
if ($Mode -eq 'face') {
    $tab = Elements | Where-Object Label -eq 'Split screen for two people across a table' | Select-Object -First 1
    if (-not $tab) { throw 'Face to face tab not found' }
    Tap $tab
}
$start = Elements | Where-Object { $_.Label -eq 'Start conversation' -and $_.Y2 -gt $_.Y1 } | Select-Object -First 1
if (-not $start) { throw 'Start conversation not found' }
# uiautomator cannot dump at all while a conversation runs: the breathing listening dot is an endless
# animation, so the screen never reaches the idle state a dump waits for. End conversation takes the
# bottom action slot (Clear conversation's when that is shown, else Start's), so note it now.
$endSlot = Elements | Where-Object { $_.Label -in 'Start conversation', 'Clear conversation' -and $_.Y2 -gt $_.Y1 } | Sort-Object Y2 | Select-Object -Last 1
if (-not $endSlot) { throw 'Could not note where End conversation will appear' }
adb logcat -c
Tap $start
$ready = $null
$deadline = (Get-Date).AddSeconds(90)
while (-not $ready -and (Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 750
    # Animated React Native views can keep uiautomator from reaching its idle state.
    # The native capture diagnostic is the authoritative indication that recording began.
    $ready = adb logcat -d -s TranslaterAudio:* | Select-String -Pattern 'recording' | Select-Object -First 1
}
if (-not $ready) { throw 'The recogniser did not enter its listening state within 90 seconds' }
if ($Processing -eq 'Test recording') {
    $duration = [double](python -c "import sys,wave; w=wave.open(sys.argv[1]); print(w.getnframes()/w.getframerate())" $audio)
    Start-Sleep -Seconds ([math]::Ceiling($duration))
} elseif ($Reactive) {
    $lines = @(Get-ChildItem ".local\test-conversations\$Conversation-lines\*.wav" | Sort-Object Name)
    $texts = @(Import-Csv ".local\test-conversations\$Conversation.tsv" -Delimiter "`t" -Encoding UTF8)
    if ($lines.Count -ne $texts.Count) { throw "Regenerate $Conversation to get one audio file per line" }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $rows = @("start_s`tvoice`ttext")
    $missed = 0
    for ($i = 0; $i -lt $lines.Count; $i++) {
        $rows += ('{0:F2}' -f (1.0 + $clock.Elapsed.TotalSeconds)) + "`t$($texts[$i].voice)`t$($texts[$i].text)"
        $before = Timing
        (New-Object System.Media.SoundPlayer $lines[$i].FullName).PlaySync()
        if (-not (Wait-ForTranslation $before)) { $missed++ }
        Start-Sleep -Milliseconds 1000  # a person's reaction after the phone stops talking
    }
    "reactive: $($lines.Count) lines, $missed without a spoken translation before timeout"
    $scoreScript = "$Conversation-reactive"
    [IO.File]::WriteAllLines((Join-Path $root ".local\test-conversations\$scoreScript.tsv"), $rows, (New-Object Text.UTF8Encoding $false))
} else {
    $player = New-Object System.Media.SoundPlayer $audio
    $player.PlaySync()
}
Start-Sleep -Seconds 10
$shot = ".local\screens\trial-$Conversation-$(Get-Date -Format HHmmss).png"
adb shell screencap -p /sdcard/screen.png; adb pull /sdcard/screen.png $shot 2>&1 | Out-Null
# End the conversation before leaving the app: Home alone keeps it listening in the background, and a
# recording pulled while open has a 0-frame header and a cut-off events file. The app writes the
# reference line just before it closes a recording, so that line marks the file as finished.
Tap $endSlot
$closed = $false
for ($i = 0; $i -lt 20 -and -not $closed; $i++) {
    Start-Sleep -Milliseconds 500
    $closed = [bool](adb shell 'grep -l "late frames" $(ls -t /sdcard/Android/data/com.translater.app/files/recordings/*.events.tsv | head -1) 2>/dev/null')
}
if (-not $closed) { 'The recording did not close within 10 s of tapping End conversation' }
adb shell input keyevent KEYCODE_HOME
Start-Sleep -Seconds 2
$playback = adb logcat -d -s ReactNativeJS:* | Select-String 'speech for' | ForEach-Object { $_.Line -replace '^.*\[timing\] ', '' }
"playback: $($playback.Count) translations spoken"; $playback | Group-Object { $_ -replace '^speech for (\w+).* via (.*)$', '$1 -> $2' } | ForEach-Object { "  $($_.Count) x $($_.Name)" }
# The model's own time per call, beside the app's, so a slow line separates the model from the queue around it.
$native = adb logcat -d -s TranslaterTiming:* | Select-String 'llm translation' | ForEach-Object { [int]([regex]::Match($_.Line, 'in (\d+) ms').Groups[1].Value) }
if ($native.Count) { "model: $($native.Count) calls, median $(($native | Sort-Object)[[int]($native.Count / 2)]) ms, slowest $(($native | Measure-Object -Maximum).Maximum) ms" }
adb logcat -d -s ReactNativeJS:* | Select-String 'repeated its context' | ForEach-Object { "  $($_.Line -replace '^.*\[timing\] ', '')" }
python scripts/replay-recognition.py --pull | Out-Null
adb shell monkey -p com.translater.app -c android.intent.category.LAUNCHER 1 2>&1 | Out-Null
Start-Sleep -Seconds 3
Configure $everyday 'false' | Out-Null
if ($Swap) {
    # Leave the phone on the language pair it started with.
    $swapBack = Elements | Where-Object Label -eq 'Swap languages' | Select-Object -First 1
    if ($swapBack) { Tap $swapBack }
}
$events = Get-ChildItem .local\recordings\*.events.tsv | Sort-Object LastWriteTime | Select-Object -Last 1
"recording: $($events.Name)   screenshot: $shot"
python scripts/score-conversation.py "--script=$scoreScript" $events.FullName | Select-String 'overall'
python scripts/score-conversation.py "--script=$scoreScript" --entries $events.FullName
