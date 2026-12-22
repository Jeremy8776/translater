package com.translater.speech;

import com.facebook.react.ReactPackage;
import com.facebook.react.bridge.NativeModule;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.uimanager.ViewManager;
import java.util.Collections;
import java.util.Arrays;
import java.util.List;

/** Small standalone bridge, independent of modified Whisper package contents. */
public final class TranslatorSpeechPackage implements ReactPackage {
    @Override public List<NativeModule> createNativeModules(ReactApplicationContext context) {
        return Arrays.asList(new TranslatorSpeechModule(context), new TranslatorAudioProbe(context), new OfflineSpeechModule(context),
            new com.translater.recognition.SherpaRecognizerModule(context),
            new com.translater.recognition.RecognitionInstallerModule(context),
            new com.translater.recognition.SpeakerEmbeddingModule(context),
            new com.translater.recognition.KeptLogModule(context),
            new com.translater.translation.MlKitTranslatorModule(context),
            new com.translater.translate.LlmTranslatorModule(context),
            new KeyboardLanguageModule(context),
            new ScreenAwakeModule(context),
            new PostureModule(context));
    }
    @Override public List<ViewManager> createViewManagers(ReactApplicationContext context) {
        return Collections.emptyList();
    }
}
