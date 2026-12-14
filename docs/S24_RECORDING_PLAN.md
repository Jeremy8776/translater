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

## Before the session: one build change

The replay recorder (`SessionRecorder`) captures one channel and writes 2: raw mic and processed.
That is not enough for either idea. Add a developer-only mode:

- Capture **stereo** from the chosen source (`AudioFormat.CHANNEL_IN_STEREO`), only when the probe
  (step A) shows two independent channels.
- Write a **4-channel** WAV: 0 = mic A raw, 1 = mic B raw, 2 = processed signal the recognizer got,
  3 = **playback reference**, the exact PCM the app played, placed at the time it sounded (the
  timestamps `ReferenceQueue` already uses).
- Recognition still runs on mic A through the normal path, so the session behaves as it does today.
  `WavSource` already reads channel 0 of a multi-channel file, so replay keeps working.
- Log `getActiveMicrophones()` and the channel mapping once at the start, in the events file.

Tests: extend `SessionRecorderTest` for 4 channels and the reference placement. No acoustic test.

## The session

Quiet room, phone on the table, speaker volume as used in real conversation. Same position for every
step unless the step says otherwise. Each step is its own recording, named in brackets.

### A. Probe the microphones (5 min, no build change needed)

Run the existing audio probe in stereo at 16 kHz for each source: `MIC`, `UNPROCESSED`,
`VOICE_RECOGNITION`, `CAMCORDER`. Speak normally for 20 s on each, from the front, then from the top
edge.

Record per source: channel count granted, per-channel level, channel correlation, active microphones
and their mapping (direct or processed).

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
