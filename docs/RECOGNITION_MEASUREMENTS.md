# S24 recognition observations — 12 September 2026

This is a partial hardware observation, not an acceptance benchmark.

| Field | Observation |
| --- | --- |
| Device | Samsung SM-S9260; reported SoC SM8650; Android 16 |
| Runtime | sherpa-onnx 1.13.7, ARM64, CPU, 2 threads |
| Models | Pinned bilingual zh/en int8 set; 198,270,793 bytes; checksums verified |
| Installation | Updated debug APK and private model files installed successfully |
| Captured audio shown | 3.2 seconds |
| Recognizer work / audio time | 0.073 over this short run |
| Model load | 617 ms, after integrity verification |
| Integrity verification | 138 ms |
| First caption | None reported in this run |
| Sampled peak whole-app PSS | 730 MB |
| Reported thermal state | NONE |
| Actual input | SM-S9260 built-in phone microphone confirmed |
| Stopped state | Start button restored; Android microphone operation had a completed duration |

Measurements were read from the phone's diagnostic panel around 16:49 local time.
The app showed a 3.2-second run while the development computer was recovering its USB
connection. The test did not establish whether useful speech was present in that run.

The model loaded and captured samples reached the actual native recognizer, which is
stronger evidence than compilation or mocked tests. It does not establish speech quality,
first-caption latency from speech onset, ten-minute endurance, battery consumption or
recognizer-only memory. The 730 MB process reading includes the entire development app.
It cannot be compared directly with the plan's recognizer-only memory thresholds.

The Android debugging server stalled while transferring a UI report. Restarting the
identified server and reading the report directly with `adb shell cat` recovered access.
No phone reset or app-data clearing was used. This is not evidence of an ASR crash.

## Decision

**Continue measuring; no on-device viability verdict yet.** A known spoken sentence and
then a bounded ten-minute session are the next tests. Production offline translation,
voice matching and earbud/speaker playback are still outside this diagnostic.

---

# Caption confirmed — 12 September 2026, 20:41

The earlier run could not show that recognition produced anything. It now does.

## Method

An in-app loopback was added to the diagnostic: while capture runs, the app speaks a known
sentence through the phone speaker, so its own microphone hears it. This needs no person
present and is repeatable. It is also the acoustic path the design's feedback control must
later defeat, so the same control doubles as the echo test harness.

Probe phrase: *"The train to the airport leaves at half past four."*

## Result

| Field | Observation |
| --- | --- |
| Caption produced | `THE TRAIN TO THE AIRPORT LEAVES AT HALF PAST FOUR` |
| Accuracy on this phrase | Word-perfect |
| Recognition work / audio time | 0.082 over 30.0 s of audio |
| Model load | 546 ms |
| Integrity verification | 183 ms |
| First caption after capture began | 7238 ms |
| Duration | 30 s bounded run |

The real-time factor is consistent with the earlier 0.073 but now means something
different: the earlier figure was measured over audio containing no confirmed speech, so it
described idling. This one describes actual decoding.

## What this does and does not establish

**Established.** The pinned sherpa-onnx runtime and bilingual model load, consume
microphone audio, and return correct English text on this device, comfortably faster than
real time, with a sub-second model load.

**Not established.** Synthesised speech is cleaner and louder than a real voice, and the
phone's own speaker is inches from its microphone rather than across a table. Accuracy on
conversational speech, at distance, in noise, is untested and should be assumed worse; an
earlier run against room noise produced text like `LAUNDRY DETERMS EVEN ALSO CALLS THAT
ONE`, which is the same engine failing on a hard input.

The 7238 ms first-caption figure still includes the silence before the probe played. It is
not speech-onset latency and must not be compared with the plan's threshold.

The Chinese probe fired after the bounded run had ended, so Chinese recognition remains
unconfirmed.

Ten-minute endurance, battery, thermals under load, and recognizer-only memory are still
outstanding.

## Decision

**On-device recognition is viable enough to continue.** Two of the plan's five exit
criteria now have supporting evidence: real-time factor and model load are both well inside
the "supports on-device" band. Speech-onset latency, memory and thermal endurance remain
unmeasured, so this is a green light to proceed, not a completed acceptance.
