const { withDangerousMod, withFinalizedMod, withMainApplication, withAndroidManifest, withAppBuildGradle } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');
const process = require('node:process');
const registration = 'add(com.translater.speech.TranslatorSpeechPackage())';

/** Target only package registration and preserve unrelated native customizations. */
function register(contents) {
    if (contents.includes(registration)) return contents;
    const anchor = 'PackageList(this).packages.apply {';
    if (!contents.includes(anchor)) throw new Error('Cannot find MainApplication package registration.');
    return contents.replace(anchor, anchor + '\n              ' + registration);
}

/** Keep project-owned Java sources reproducible after Expo prebuild. */
function copySources(root) {
    const destination = path.join(root, 'android/app/src/main/java/com/translater/speech');
    fs.mkdirSync(destination, { recursive: true });
    for (const filename of ['TranslatorSpeechModule.java', 'TranslatorSpeechPackage.java', 'TranslatorAudioProbe.java', 'AudioChannelMetrics.java', 'OfflineSpeechModule.java', 'OfflineVoicePolicy.java', 'OutputRoutePolicy.java', 'PcmPlayer.java', 'PlaybackPath.java', 'PlaybackTurns.java', 'VoiceChoicePolicy.java', 'VoiceProbe.java', 'WavPcm.java', 'NeuralVoices.java', 'NeuralVoicePolicy.java', 'EnglishPhonemes.java', 'KeyboardLanguageModule.java', 'ScreenAwakeModule.java']) {
        fs.copyFileSync(path.join(root, 'native/speech', filename), path.join(destination, filename));
    }
    const recognition = path.join(root, 'android/app/src/main/java/com/translater/recognition');
    fs.mkdirSync(recognition, { recursive: true });
    for (const filename of ['RecognitionModel.java', 'RecognitionMetrics.java', 'SherpaRecognizerModule.java', 'SpeakerEmbeddingModule.java', 'ModelInstaller.java', 'RecognitionInstallerModule.java', 'InputGain.java', 'SessionRecorder.java', 'WavSource.java', 'RollingCommit.java', 'DecodeWindow.java', 'OnceDecoder.java', 'RollingRecognizer.java', 'SentenceModel.java', 'ReplyHold.java', 'ReplyEnd.java', 'ReplyWords.java', 'ReplyPhrases.java', 'ReplyLevels.java', 'ReplyEar.java', 'ReplyRecognizer.java', 'ReplyHeadphones.java', 'HeadsetMicrophone.java', 'HeadsetMicPolicy.java', 'HeadsetQueue.java', 'MediaTap.java', 'TapControls.java', 'RecognitionEvents.java', 'LanguageGuard.java', 'PitchGender.java', 'EchoCanceller.java', 'ReferenceQueue.java', 'ReferenceTrack.java', 'PhoneMicrophone.java', 'RoomActivity.java', 'ListeningService.java', 'VerifiedStamp.java', 'ModelShelf.java', 'EnduranceLog.java', 'KeptLogFile.java', 'KeptLogModule.java']) {
        fs.copyFileSync(path.join(root, 'native/recognition', filename), path.join(recognition, filename));
    }
    // WebRTC AEC3 with a JNI bridge, built from pinned source by scripts/build-echo-canceller.ps1.
    const echo = path.join(root, '.local/echo-runtime/arm64-v8a/libtranslater_echo.so');
    if (!fs.existsSync(echo)) throw new Error('Run scripts/build-echo-canceller.ps1 before Android sync or prebuild.');
    const jniLibs = path.join(root, 'android/app/src/main/jniLibs/arm64-v8a');
    fs.mkdirSync(jniLibs, { recursive: true });
    fs.copyFileSync(echo, path.join(jniLibs, 'libtranslater_echo.so'));
    // Offline Hy-MT2 translation: llama.cpp with a JNI bridge, built by scripts/build-translator.ps1.
    const translate = path.join(root, 'android/app/src/main/java/com/translater/translate');
    fs.mkdirSync(translate, { recursive: true });
    fs.copyFileSync(path.join(root, 'native/translate/LlmTranslatorModule.java'), path.join(translate, 'LlmTranslatorModule.java'));
    fs.copyFileSync(path.join(root, 'native/translate/TranslationPrompt.java'), path.join(translate, 'TranslationPrompt.java'));
    fs.copyFileSync(path.join(root, 'native/translate/ReadAhead.java'), path.join(translate, 'ReadAhead.java'));
    // The app ships the Hexagon NPU library (scripts/build-translator-hexagon.ps1), which also runs on the CPU;
    // TRANSLATER_LLM=cpu builds with the CPU-only library (scripts/build-translator.ps1) instead.
    const variant = process.env.TRANSLATER_LLM === 'cpu' ? 'arm64-v8a' : 'hexagon';
    const llm = path.join(root, `.local/translator-runtime/${variant}/libtranslater_llm.so`);
    if (!fs.existsSync(llm)) throw new Error(`Run scripts/build-translator${variant === 'hexagon' ? '-hexagon' : ''}.ps1 before Android sync or prebuild.`);
    fs.copyFileSync(llm, path.join(jniLibs, 'libtranslater_llm.so'));
    const assets = path.join(root, 'android/app/src/main/assets');
    fs.mkdirSync(assets, { recursive: true });
    fs.copyFileSync(path.join(root, 'config/recognition-model.json'), path.join(assets, 'recognition-model.json'));
    fs.copyFileSync(path.join(root, 'config/sentence-model.json'), path.join(assets, 'sentence-model.json'));
    fs.copyFileSync(path.join(root, 'config/listen-model.json'), path.join(assets, 'listen-model.json'));
    fs.copyFileSync(path.join(root, 'config/speaker-model.json'), path.join(assets, 'speaker-model.json'));
    fs.copyFileSync(path.join(root, 'config/translation-model.json'), path.join(assets, 'translation-model.json'));
    // The NPU-side library runs on the DSP, which reads it from a file, so it travels as an asset that
    // LlmTranslatorModule copies to app storage. A CPU-only build carries none, and the module skips the NPU.
    const htp = path.join(assets, 'libggml-htp-v75.so');
    if (variant === 'hexagon') {
        const built = path.join(root, '.local/translator-runtime/hexagon/libggml-htp-v75.so');
        if (!fs.existsSync(built)) throw new Error('Run scripts/build-translator-hexagon.ps1 before Android sync or prebuild.');
        fs.copyFileSync(built, htp);
    } else fs.rmSync(htp, { force: true });
    fs.copyFileSync(path.join(root, 'config/neural-voice.json'), path.join(assets, 'neural-voice.json'));
    // GTCRN denoiser (0.5 MB) cleans a copy of the audio so Silero hears soft, reverberant speech; shipped in the APK.
    fs.copyFileSync(path.join(root, 'native/models/gtcrn_simple.onnx'), path.join(assets, 'gtcrn_simple.onnx'));
    const runtime = path.join(root, '.local/recognition-runtime/sherpa-onnx-2.0.2.aar');
    if (!fs.existsSync(runtime)) throw new Error('Run scripts/prepare-recognition-runtime.ps1 before Android sync or prebuild.');
    const hash = require('node:crypto').createHash('sha256').update(fs.readFileSync(runtime)).digest('hex');
    if (hash !== 'cb73564809268c8b96bf98f1a32b0b3b611e01d028d22f10beb57ef55418c0cb') throw new Error('Recognition runtime checksum mismatch.');
    fs.mkdirSync(path.join(root, 'android/app/libs'), { recursive: true });
    fs.copyFileSync(runtime, path.join(root, 'android/app/libs/sherpa-onnx-2.0.2.aar'));
}

/** Keep fresh prebuilds and existing Android checkouts on the same pinned runtime. */
function configureRecognition(contents) {
    const dependency = 'implementation files("libs/sherpa-onnx-2.0.2.aar")';
    const abi = '// Recognition spike targets the verified S24 ARM64 device only.\nandroid { defaultConfig { ndk { abiFilters.clear(); abiFilters.add("arm64-v8a") } } }';
    if (!contents.includes('// Recognition spike targets')) contents += '\n' + abi + '\n';
    const excludes = '// Exclude unused ABIs before merging transitive runtime libraries.\nandroid { packagingOptions { jniLibs { excludes += ["**/x86/**", "**/x86_64/**", "**/armeabi-v7a/**"] } } }';
    if (!contents.includes('// Exclude unused ABIs')) contents += '\n' + excludes + '\n';
    if (contents.includes(dependency)) return contents;
    if (!contents.includes('dependencies {')) throw new Error('Cannot find Android dependencies.');
    return contents.replace('dependencies {', 'dependencies {\n    ' + dependency);
}

const LISTENING_SERVICE = 'com.translater.recognition.ListeningService';
const DSP_LIBRARY = 'libcdsprpc.so';
/** POST_NOTIFICATIONS shows the listening notification on Android 13+; the service runs without it. */
const LISTENING_PERMISSIONS = ['android.permission.FOREGROUND_SERVICE', 'android.permission.FOREGROUND_SERVICE_MICROPHONE', 'android.permission.WAKE_LOCK', 'android.permission.POST_NOTIFICATIONS'];

/**
 * Declare the background listening service and its permissions in manifest text. Text, not the
 * parsed tree, so the same function serves prebuild and the sync of an existing checkout.
 */
function configureListening(manifest) {
    for (const permission of LISTENING_PERMISSIONS) {
        if (manifest.includes(`"${permission}"`)) continue;
        if (!manifest.includes('<uses-permission ')) throw new Error('Android manifest permissions missing.');
        manifest = manifest.replace('<uses-permission ', `<uses-permission android:name="${permission}"/>\n  <uses-permission `);
    }
    // The NPU calls the DSP through this vendor library; an app may only open it when declared. Optional, so phones without it still install.
    if (!manifest.includes(DSP_LIBRARY) && manifest.includes('</application>')) {
        manifest = manifest.replace('</application>', `  <uses-native-library android:name="${DSP_LIBRARY}" android:required="false"/>\n  </application>`);
    }
    if (manifest.includes(LISTENING_SERVICE)) return manifest;
    if (!manifest.includes('</application>')) throw new Error('Android manifest application section missing.');
    return manifest.replace('</application>', `  <service android:name="${LISTENING_SERVICE}" android:foregroundServiceType="microphone" android:exported="false"/>\n  </application>`);
}

module.exports = function withTranslatorSpeech(config) {
    config = withAppBuildGradle(config, mod => { mod.modResults.contents = configureRecognition(mod.modResults.contents); return mod; });
    config = withMainApplication(config, mod => { mod.modResults.contents = register(mod.modResults.contents); return mod; });
    config = withAndroidManifest(config, mod => {
        const manifest = mod.modResults.manifest;
        manifest.queries ||= [{}];
        manifest.queries[0].intent ||= [];
        const intents = manifest.queries[0].intent;
        if (!intents.some(intent => intent.action?.some(action => action.$?.['android:name'] === 'android.speech.RecognitionService'))) {
            intents.push({ action: [{ $: { 'android:name': 'android.speech.RecognitionService' } }] });
        }
        if (!intents.some(intent => intent.action?.some(action => action.$?.['android:name'] === 'android.intent.action.TTS_SERVICE'))) {
            intents.push({ action: [{ $: { 'android:name': 'android.intent.action.TTS_SERVICE' } }] });
        }
        return mod;
    });
    config = withDangerousMod(config, ['android', async mod => { copySources(mod.modRequest.projectRoot); return mod; }]);
    // Finalized mods run after the manifest mod has written its file; a dangerous mod runs before and would be overwritten.
    return withFinalizedMod(config, ['android', async mod => {
        const manifestPath = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/AndroidManifest.xml');
        fs.writeFileSync(manifestPath, configureListening(fs.readFileSync(manifestPath, 'utf8')));
        return mod;
    }]);
};
module.exports.register = register;
module.exports.copySources = copySources;
module.exports.configureRecognition = configureRecognition;
module.exports.configureListening = configureListening;
