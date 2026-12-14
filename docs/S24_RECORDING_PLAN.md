# S24 recording plan: speaker null and personal VAD

Written 14/12/2026. The text-side ideas are measured and closed (see
[Simultaneous translation research](SIMULTANEOUS_TRANSLATION_RESEARCH.md)). The two ideas left need
audio recorded on the phone:

1. **A beam null toward the phone's own speaker.** Use two microphones to cancel the sound that comes
   from a fixed place (the loudspeaker), before AEC3. The loudspeaker can be over 30 dB louder than the
   talker at the microphone, and a linear canceller removes about 20 dB. That gap may be why AEC3 alone
   leaves echo on the S24.
2. **Personal VAD.** Label each frame as wearer, other person, phone or silence, so the phone's own
   voice and the wearer are not translated as "them".

One session of about 45 minutes collects everything. The desk work happens afterwards, on replay.

## Before the session: the build change (done 14/12/2026)

The replay recorder (`SessionRecorder`) used to write 2 channels: raw mic and processed. It now
writes a **4-channel** 16 kHz WAV for every saved session:

| Channel | Content |
| --- | --- |
| 0 | Mic A before gain (unchanged) |
| 1 | The processed signal the recognizer got (unchanged) |
| 2 | Mic B, when a stereo setting is chosen; silence otherwise |
| 3 | The app's own playback, placed at the time it sounded (`ReferenceTrack`, resampled to 16 kHz) |

Channels 0 and 1 kept their places, so the replay scripts read old and new files alike.

- Settings > Developer tools > Microphone processing has two new choices: **Two microphones**
  (`MIC`, stereo) and **Two raw microphones** (`UNPROCESSED`, stereo). `PhoneMicrophone` opens the
  capture; recognition, gain and AEC3 still run on the first channel only.
- The events file gets a `microphones` line at the start (channel count, active microphones, their
  positions and whether each channel is direct or processed) and a `reference` line at the end with
  the count of playback frames that arrived too late to place.
- Host tests: `ReferenceTrackTest` (placement, 24 kHz resampling without gaps, split reads, late
  frames, active only while recording) and `SessionRecorderTest` (4-channel layout). The Android
  classes compile against `android.jar`. Not verified: the recognizer module in a full app build,
  and real stereo capture on the S24.

### First device check, 14/12/2026

Two one-minute `family-casual` trials through the PC speakers, earbuds connected:

| Setting | Channels | Mic A against mic B | Active microphones reported |
| --- | --- | --- | --- |
| Two microphones (`MIC`) | 4 written | Correlation 0.995, 1 sample apart, levels within 0.5 dB below 4 kHz, 3.6 dB apart above | One (`builtin_mic_1`) |
| Two raw microphones (`UNPROCESSED`) | 4 written | Bit-identical | One (`builtin_mic_1`) |

| Two video microphones (`CAMCORDER`) | Correlation 0.58 overall, 0.91 at a 5-sample lag on the loudest speech; band correlation falls from 0.92 (100 to 500 Hz) to 0.09 (4 to 8 kHz); mic A 5.5 to 8 dB louder | Two: `builtin_mic_1` at the bottom (y 0.6 cm) and `builtin_mic_2` at the top (y 14.6 cm), both mapped "processed" |

- The recorder works on the phone: 4 channels, mic B filled, the `microphones` line written.
- `MIC` and `UNPROCESSED` give one microphone. `UNPROCESSED` copies it into both channels. `MIC`
  differs only slightly, which looks like processing, not a second microphone.
- **`CAMCORDER` gives two real microphones**, about 14 cm apart, bottom and top. The 5-sample lag
  (0.3 ms, about 11 cm of path) and the loss of correlation at high frequencies are what two spaced
  microphones produce. Both channels are marked "processed", so Samsung applies some processing; the
  bench must check it is the same on both and does not change over time. Steps B to F use **Two video
  microphones**.
- Channel 3 was silent because nothing played on the phone speaker: the earbuds took the first
  trials, and Listen mode never uses the speaker. The echo steps need the earbuds disconnected and
  **Face to face** or **Focus** mode with the speaker on.
- The trial script pulled the recording while the session was still running in the background, so the
  WAV header said 0 frames and the events file was cut off. Fixed: the script now taps End
  conversation and waits for the recording to close, and `replay-recognition.py --pull` repairs the
  sizes of an unfinished WAV and leaves it on the phone instead of deleting it.
- Face to face trial (`acoustic-trial.ps1 -Mode face`), two video microphones: 24 translations on the
  phone speaker, and channel 3 held playback in 52 of 150 s. The pull repaired the header correctly.
  Two things are still open:
  - Fixed 14/12/2026: the script did not find **End conversation**. While a conversation runs, the
    breathing listening dot is an endless animation, so uiautomator never reaches its idle state and
    every dump fails ("could not get idle state"). The script then read the stale dump left from the
    Settings step. It now deletes the old dump before each one, and notes the bottom action slot before
    starting (End conversation takes that slot). Verified with a face to face `listen-zh` trial: the
    recording closed on its own and the pull left nothing on the phone.
  - Settled 14/12/2026: **the echo reaches the microphones about 119 ms after channel 3 places it.**
    A `-Reactive` face to face trial (`face-zh`) leaves stretches where only the phone speaks, since the
    PC waits for each translation. In all eight such stretches GCC-PHAT (`scripts/echo-delay.py`) peaks
    at 117.5 to 120.6 ms on both microphones. Plain correlation stays weak (0.05 to 0.26, sign varies),
    which points to reverberation and Samsung's processing, not to a wrong delay. So the replay desk
    work must shift channel 3 by about 119 ms. In the app, the reference reaches AEC3 with a 30 ms lead
    (`ReferenceQueue.LEAD_NANOS`); whether AEC3's own delay estimator covers the rest is a question for
    the desk work, and nothing changes in the app until then.
  - Step B needs no build change: a `-Reactive` face to face trial gives echo-only stretches between
    the PC's lines.

## The session

Quiet room, phone on the table, speaker volume as used in real conversation. Same position for every
step unless the step says otherwise. Each step is its own recording, named in brackets.

### A. Probe the microphones (5 min, no build change needed)

Run the existing audio probe in stereo at 16 kHz for each source: `MIC`, `UNPROCESSED`,
`VOICE_RECOGNITION`, `CAMCORDER`. Speak normally for 20 s on each, from the front, then from the top
edge.

Record per source: channel count granted, per-channel level, channel correlation, active microphones
and their mapping (direct or processed).

Then pick the matching Settings choice for steps B to F: **Two microphones** for `MIC`, **Two raw
microphones** for `UNPROCESSED`. If only `VOICE_RECOGNITION` or `CAMCORDER` gives two real channels,
the build needs that source added first.

**Go:** at least one source gives two channels mapped "direct", with correlation clearly below 1
and levels that change when you move from front to top.
**Stop:** every source duplicates one microphone or reports "processed". Then the null is not
possible on this phone; note it and skip B to D. Personal VAD (E, F) still goes ahead in mono.

### B. Echo only (5 min) [echo-only]

Nobody speaks. The app speaks a fixed list of 20 translations, Chinese and English, through its
speaker. Run it twice: normal volume, then full volume.

Gives the echo path from the loudspeaker to each microphone, with no talker in the way. This is what
the null is designed from.

### C. Talking over the phone (10 min) [double-talk]

The phone speaks the same list. Read the English lines of `family-casual` aloud from 50 cm while it
speaks, so most of your lines overlap its voice. Then 2 minutes with no playback, for a clean
baseline of your voice.

Gives: does the null keep your voice while it removes the phone's? Scored by recognition of your
lines, not by loudness.

### D. Moving the phone (5 min) [double-talk-hand]

Repeat C with the phone held in the hand at chest height, then flat on a soft surface (sofa).

Gives the disqualifier: the speaker is fixed to the phone, so the null should survive, but reflections
change with the surface. If the gain vanishes off the table, the null is not worth building.

### E. Voiceprint enrolment (3 min)

Run the app's normal enrolment (four read sentences), fresh, in this room.

### F. Three voices (15 min) [three-voices]

A normal hands-free session with the phone speaking its translations:

- You speak your lines of the script live.
- A second person speaks the other side, if one is available. If not, the desktop plays the other side
  through its speakers at 1 m with `acoustic-trial.ps1 -Reactive`. The test voices are synthetic, so a
  second real person is much better evidence. Note which was used.
- At least 10 places where two of the three talk at once.

Gives labelled frames for personal VAD: phone (from channel 3), you and the other person (from the
script timing, checked by hand on the overlaps).

## After the session: desk work on replay

Pull with `python scripts/replay-recognition.py --pull`. Nothing below runs on the phone.

### Null toward the speaker

1. From B, estimate the transfer from mic A to mic B for the loudspeaker, per frequency band.
2. Null output = mic A minus mic B filtered by that transfer. It removes whatever arrives the way the
   loudspeaker does, and keeps sound from other directions.
3. Run AEC3 (the app's build, on the desktop) on the null output with channel 3 as reference.
4. Compare against AEC3 alone on mic A.

**Gate:** on C, at least 10 dB less residual echo than AEC3 alone during playback, and recognition of
your lines no worse in order (same scorer, same script). On D, the gain holds within 5 dB.

### Personal VAD

1. Baseline first, no new model: the app's voiceprint embedding on 0.5 s windows of the echo-cancelled
   signal, against your fresh enrolment. On 14/09/2026 this did not separate you from the phone
   (0.42 to 0.44 against 0.43), but that was before AEC3 had a reference.
2. Use channel 3 to label phone frames directly. If phone frames are already removed by the reference,
   personal VAD only has to split you from the other person, which is an easier task.
3. Only if the baseline fails: look for a small frame-level model with released weights. The paper's
   130k model has no released weights that were found, so this may mean training one, which is a
   separate decision.

**Gate:** on F, fewer of your own lines translated as "them", and none of the other person's lines
lost, compared with today's build on the same recording.

## Not in scope

- Bluetooth earbud microphones (separate capability work).
- Bone conduction own-voice detection (needs hardware ordinary earbuds do not expose).
- Changes to the shipped audio path. Nothing goes into the app until a gate above passes on replay.
