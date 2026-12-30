# Application boundaries

Checked against the `src/` tree on 8 December 2026; modes updated on 21 December 2026, when Speaker
mode was removed. The app is offline only: there is no cloud translator and no provider
configuration. The product contract is [PRODUCT_INTENT](../docs/PRODUCT_INTENT.md); measurements are
in [Fluid interpretation](../docs/FLUID_INTERPRETATION.md); the next work is in the [improvement
plan](../docs/IMPROVEMENT_PLAN.md).

## Screen and modes

- `screens/TranslationScreen.tsx` switches between three modes from one control: **Listen** (one
  way, translated into headphones, with a held reply said aloud), **Face to face** (split screen for two people) and **Type**.
  `translationStyles.ts` owns its responsive layout. A running conversation locks mode and languages.
- `components/ConversationMode.tsx` runs Listen and Face to face through `hooks/useConversation.ts`.
  `ConversationViews.tsx` holds the two layouts (`ListenView`, `SplitView`).
- `components/Conversation.tsx` and `hooks/useTranslation.ts` run Type. Typing translates with the
  same offline engines. The message is translated while it is typed (`services/typingPreview.ts`);
  Enter or the send button adds it to the transcript, empties the field and reads it aloud.
- `components/Controls.tsx` supplies shared actions and sheets. `LanguagePicker.tsx`,
  `ListeningPulse.tsx` and `StatusTicker.tsx` are the small shared pieces.
- `components/SettingsModal.tsx` holds everything else, as labelled cards of rows built from
  `SettingsParts.tsx`: `OfflineRecognition`, `OfflineTranslation`, `OfflineVoices`, `VoiceSelector`,
  `WearerVoice`, and the developer tools `MicrophoneProcessingChoice`, `AudioProbe` and
  `RecognitionSpike`.
- `config/languages.ts` is the shared language catalogue. Each language states its recogniser code (`speech`), or
  null when the phone cannot hear it: Spanish, French and German are Type only, and Listen and Face to face show
  `TypeOnlyNotice` instead of starting. The conversation's codes go to native with each start, where
  `LanguageGuard` keeps sentences in them. `config/microphone.ts` names the Android
  microphone processing choices. `config/voiceNames.ts` is the one table of measured voices (name, gender, speaker). `config/voiceChoice.ts` turns Settings into the ordered voices handed to native, with the cloud switch (off by default); `services/voiceCatalogue.ts` lists and previews them.
- `theme` owns appearance tokens.

## Conversation core

- `hooks/useConversation.ts` builds one session: engines, speech output, the speaker tracker and the
  timing log. It passes `listenOnly` for Listen.
- `services/conversationCapture.ts` owns asynchronous preparation, Stop cancellation and capture
  renewal, while keeping one logical conversation. It logs each start's timing, each renewal and
  how long a conversation listened.
- `services/transcriptStore.ts` keeps the last conversation in one file in the app's private
  documents folder, so the transcript survives Stop, a mode switch and the app being killed. It is
  restored for the same mode and language pair, and Clear conversation deletes it. One saved by the
  removed Speaker mode opens in Face to face.
- `services/conversationSession.ts` removes the phone's own playback, picks the direction, joins
  short pieces, serialises translation and playback, and keeps failed originals. In Listen every
  phrase is translated as the other person's, but a line the taught voiceprint confidently matches
  is marked as the wearer's and shown without being played.
- Replying inside Listen: `services/replyControl.ts` is the life of a reply, held or tapped, `replyTurns.ts` translates
  and speaks each press beside Listen's session, and `replyEcho.ts` removes the phone's spoken reply from what
  Listen hears. `lineTranslation.ts` is the one guarded translation call both use. Natively, `ReplyHold.java` takes
  the press out of the room audio, `ReplyRecognizer.java` recognises it, and `ReplyEnd.java` decides where to cut the replies
  of a microphone left open by a tap; `ReplyPhrases.java` finds the phrases that can leave before a pause, and `ReplyLevels.java` logs how loud the wearer and the phone are. `ReplyEar.java` holds its models; `ReplyWords.java` tells real words from those made up for silence. `components/ReplyButton.tsx` is the button.
  Headphones add their microphone and their tap: `ReplyHeadphones.java` joins `HeadsetMicrophone.java` (the call link and
  recording, with `HeadsetQueue.java` choosing headphone or phone audio per chunk) and `TapControls.java` (media buttons).
  What an open microphone hears of the other person goes to `RollingRecognizer.java`, and headphone lines meanwhile play over
  the call link (`native/speech/PlaybackPath.java`). `SentenceModel.java` loads the recogniser and keeps it between runs, and `ModelShelf.java` keeps both modes' while memory allows.
- `services/recognitionService.ts` is the bridge to the native sherpa-onnx recogniser in
  `native/recognition`. `recognitionInstallService.ts` installs and checks the model packs.
- `services/sttService.ts` adapts the Android speech bridge in `native/speech`.
- `services/textSegments.ts` splits text into comparison units: words for spaced scripts,
  characters for Chinese and Japanese. Anything that counts or compares recognition tokens must go
  through it, or it silently stops working for the primary language pair.
- `services/phraseCommitter.ts` releases only text that has stopped changing.
- `services/echoRejector.ts` discards our own synthesis when it returns as a transcript.
- `services/languageDetection.ts` tells scripts apart, splits a phrase by language and drops
  single-filler noise phrases. `conversationText.ts` decides what each reader sees.
- `services/lineReplay.ts` says a tapped line's translation again in Listen and Face to face, and picks where it is
  heard. `services/followLatest.ts` decides when a transcript scrolls to its newest line and when it keeps the
  reader's place; `hooks/useFollowLatest.ts` connects it to Listen's and Type's lists.
- `services/liveCaption.ts` translates text that is still being recognised, latest wins.
- `services/roomLevel.ts` says when the room is too quiet for Listen. `roomYield.ts` makes
  Face to face wait for a gap in the room, and tells the phone's own voice from a person talking over it. `screenAwake.ts` holds the display on through
  start-up and in Face to face. A running conversation keeps its microphone in the background
  through `native/recognition/ListeningService.java`, so Listen lets the screen sleep.
- `native/recognition/DecodeWindow.java` picks the quiet moment where speech without a pause is cut, and
  which silent decodes are tried again; `OnceDecoder.java` runs the decode and the second try.
- `native/recognition/VerifiedStamp.java` lets a start skip hashing the streaming pack while its
  files are as last verified. `EnduranceLog.java` writes one `endurance` line a minute for long
  sessions. Both must be listed in `plugins/with-translator-speech.cjs` to reach the build.

## Translation

- `services/translationEngine.ts` is the engine contract and registry. `services/engines/` holds the
  two implementations: `llmEngine.ts` (Hy-MT2-1.8B through llama.cpp, Chinese and English) and
  `onDeviceEngine.ts` (ML Kit packs, used for live captions, other pairs and as fallback).
- `services/translationQueue.ts` serialises final utterances so results cannot overwrite each other.
- `services/typingPreview.ts` translates the message being typed in Type: ML Kit on each change,
  latest wins, then Hy-MT2 once the text has rested for 700 ms. A result for older text never
  replaces a newer one, and an empty field clears it. A message sent after that pause reuses the
  Hy-MT2 result instead of translating again. Trailing Latin letters in a Chinese or Japanese draft
  are treated as half-composed pinyin and left out of the preview.
- `services/translationLeak.ts` detects a translation that repeats its context lines.

## Speech output

- `services/ttsService.ts` and `services/offlineSpeechService.ts` speak with installed device
  voices. `outputRouter.ts` assigns the destination (earbuds or speaker), sets pace from the backlog
  and serialises playback. `voiceGender.ts` picks a matching voice from the pitch the recogniser
  reports. `preferencesService.ts` stores voice and other choices.

## Speakers

- `services/speakerTracker.ts` labels voices within one conversation, from the embedding the native
  recogniser sends with each sentence. It is the only speaker code the app runs.
- `services/wearerEnrolment.ts` and `components/WearerVoice.tsx` (Settings, "Your voice") teach the
  wearer's voice from four read sentences, through the conversation's own recogniser.
  `speakerVerification.ts` (`SpeakerVerifier`) and `speakerProfileService.ts` (stored voiceprint)
  are used by Listen only. The match threshold (0.72) is unmeasured on the phone; every comparison
  logs its score as `voice match` on the timing line.
- `services/speakerEmbeddingService.ts` (a bridge that computes a voiceprint on request) is still
  unused.

## Device helpers

- `services/audioProbeService.ts` and `components/AudioProbe.tsx` expose the native microphone
  experiment, including requested and actual formats and channel metrics. Advertised capabilities
  and correlation are not proof of raw independent microphone access.
- `services/permissionService.ts` handles the microphone permission without mistaking Android's
  permission flash for the user leaving. `keyboardLanguage.ts` asks the keyboard for the layout of
  the language being typed.

Older notes: [LIVE_TRANSLATION](../LIVE_TRANSLATION.md) and
[recognition continuation](../docs/RECOGNITION_CONTINUATION.md) describe earlier stages and the
pinned runtime at the time. Check them against the code before relying on them.
