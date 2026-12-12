# First hardware test: S24 Plus and 1MORE ear clips

This build adds an Android microphone probe. It is not yet a continuous interpreter, a speaker separator, or an offline translator.

## What is working

- The browser translates typed messages through a Windows-local DeepL gateway. The supplied account key was accepted by DeepL on 12 September 2026. Real English-to-Chinese and Chinese-to-English requests were checked.
- The key is encrypted with Windows DPAPI in ignored `.local/deepl-key.dpapi`, owned by the Windows user who saved it. It is not in the browser bundle, source, APK, or Git. Do not copy the credential file to another user account and expect it to decrypt.
- Android uses its own existing secure key setup. The computer's key is not automatically transferred to the phone.
- An older unused voice-service file contained an embedded key. That credential was removed, and its unverified connection path now refuses to start without configuration.
- Settings includes a microphone test using native AudioRecord capture: input preference, actual input route, sample rate, mono channel count, received sample count, sound level, clipping, and active microphone mapping when Android exposes it.
- The probe discards PCM after measuring it; only levels and route metadata reach the interface. Capture stops after 30 seconds, on Stop, when settings closes, or when the app leaves the foreground.

## Local browser connection

From this project folder, run `./scripts/start-translation-gateway.ps1` in PowerShell as the same Windows user who saved the key. Keep that terminal running. Start Expo web on port 8083 and visit `http://localhost:8083`. Use Settings → Reconnect if the gateway started after the page.

The gateway binds only `127.0.0.1:8787`. It accepts only the local preview origins on port 8083, validates the Host header and language pair, limits messages to 5,000 characters, accepts one translation at a time and at most 30 requests per minute. It neither logs text nor returns credentials. Closing it disables browser translation. It is a development connection, not a hosted service for other devices.

## On the phone

The microphone test requires the Android development build, not Expo Go or the web preview. A debug APK also needs the Expo development server to supply the JavaScript app. Connect the phone over USB with debugging enabled; the computer must be authorised on the phone. With Expo running on port 8083, `adb reverse tcp:8083 tcp:8083` makes that server reachable through USB. Select that development server in the installed app.

1. Connect both ear clips. Open Settings → Microphone test.
2. Start with Android's default input and Speech recognition capture. Allow microphone access. Speak near the phone, then have someone across the table speak.
3. Note **actual input**, any selected-input mismatch, and whether the level changes for both people. A stronger level does not establish better intelligibility.
4. Stop. Refresh microphones, select the phone microphone explicitly, and repeat with the phone in the centre of the table.
5. If an earbud input appears, select it and repeat. This probe does not force Bluetooth call-mode negotiation. If Android routes elsewhere, the interface reports that mismatch; it is not a successful earbud test.
6. Compare Standard microphone and, if supported, Unprocessed capture. The unprocessed property is device-reported support, not proof that every hardware DSP stage is bypassed.
7. While capturing, close Settings and then repeat while leaving the app. Check the system microphone indicator releases. Also test disconnecting earbuds mid-capture.

The probe requests **16 kHz mono**, suitable for an initial speech capture test. It does not discover the hardware's maximum channels or extract individual ANC microphone feeds. Android's direct/processed mapping describes the current recording. Missing metadata is reported as unavailable.

## Remaining Live Listen work

- Continuous streaming speech recognition, with capture remaining active during translation and playback.
- Offline translation and verified offline voice packs; opt-in online fallback.
- A working playback test with phone-mic input and earbud output at the same time.
- Recurring-speaker tracking and uncertainty labels; overlap separation is a separate capability.
- Actual S24 measurements of delay, intelligibility, battery and heat. Browser text-request duration is not live speech latency.

API references: [AudioRecord](https://developer.android.com/reference/android/media/AudioRecord), [MicrophoneInfo](https://developer.android.com/reference/android/media/MicrophoneInfo). Neither provides a universal guarantee of raw ANC microphone access.
