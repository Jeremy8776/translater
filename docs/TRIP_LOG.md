# The trip log

For live testing over weeks away from a computer. The phone keeps everything needed to refine the app
afterwards. **It has no end date.** It runs until the phone is plugged in and copied. Nothing in the app
deletes a file.

It is on while **Save audio for replay testing** is on (Settings, Developer tools). That row also says
how much is saved and how much more fits.

## What is kept

All of it is under `/sdcard/Android/data/com.translater.app/files/` on the phone.

| Files | Contents |
| --- | --- |
| `recordings/session-<epoch ms>-<processing>.wav` | Sound, 16 kHz, four channels (`SessionRecorder.java`). A new file every 30 minutes. |
| `recordings/session-<epoch ms>-<processing>.events.tsv` | What was recognised, each finished screen line with its translation, replies, and a level line every second. |
| `kept-log/log-<local date>.txt` | The app's own log: durations, counts, levels, settings, crashes. No words. Epoch times, so it lines up with the recording names in any time zone. |

Lines starting `#` in the kept log are notes: which build was running, the time zone, free space, and why
Android says the app last ended.

## Limits

- Sound takes about 460 MB an hour. On 22/12/2026 the S24 had 94 GB free, which is about 190 hours.
- When less than about 5 GB would be left, sound stops and the words and the log carry on. The setting says so.
- A killed app loses at most the last 10 seconds of a recording's header. The sound itself is still in the file.
- **Uninstalling the app or clearing its data deletes everything.** Installing a new build over it
  (`adb install -r`) does not.
- The kept log starts when the app is opened. If Android kills the app, the next opening collects the
  lines it missed, as long as they are still in the phone's own log (a few hours).

## Before leaving

1. Check that the setting is on and that the hours go up after a session.
2. Copy off and clear old recordings, to start with the most room.
3. Run Listen and a reply in flight mode. Google and Hugging Face are blocked on some networks abroad, so
   every pack must already be on the phone.

While away, a note of the time when something goes wrong is the most useful thing to add.

## Reviewing it, when the phone is plugged in

Copy first. Delete nothing on the phone until the copy is checked and its owner says yes. Check that the
drive has room for it. The copy holds other people's speech, so it stays in `.local/`, which git ignores.

```powershell
adb pull -a /sdcard/Android/data/com.translater.app/files/recordings .local/trip/recordings
```

```powershell
adb pull -a /sdcard/Android/data/com.translater.app/files/kept-log .local/trip/kept-log
```

Compare the number of files and the total bytes on both sides. Then, in this order:

1. The `#` notes: how often the app ended, and why. Reason 10 is swiped away, 3 is low memory, 4 and 5 are crashes, 6 is not responding.
2. The `endurance` lines for each day: audio behind, heat, battery, sentences.
3. Times to first Chinese, and from the end of a line to its translation, against `FLUID_INTERPRETATION.md`.
4. Replies: `reply phrase`, `reply control`, `deaf`, `Room microphone reopened`.
5. The moments the wearer noted, then the worst of the rest, replayed through the desktop benches.
