package com.translater.translation;

import androidx.annotation.NonNull;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.common.model.RemoteModelManager;
import com.google.mlkit.nl.translate.TranslateLanguage;
import com.google.mlkit.nl.translate.TranslateRemoteModel;
import com.google.mlkit.nl.translate.Translation;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * On-device translation.
 *
 * A conversation cannot wait for a network round trip on every phrase, and the product
 * requires working without a connection at all. Language packs are downloaded once and
 * then everything stays on the phone.
 *
 * Translators are cached per language pair: constructing one per phrase would reload the
 * model each time and add exactly the delay this exists to remove.
 */
public final class MlKitTranslatorModule extends ReactContextBaseJavaModule {
    private final Map<String, Translator> translators = new HashMap<>();

    public MlKitTranslatorModule(ReactApplicationContext context) { super(context); }

    @Override public String getName() { return "MlKitTranslator"; }

    /** Map a catalogue code such as EN or ZH onto an ML Kit language, or null if unsupported. */
    private String resolve(String code) {
        if (code == null) return null;
        String tag = code.trim().toLowerCase(Locale.ROOT);
        int separator = tag.indexOf('-');
        if (separator > 0) tag = tag.substring(0, separator);
        return TranslateLanguage.fromLanguageTag(tag);
    }

    private synchronized Translator translator(String source, String target) {
        String key = source + '>' + target;
        Translator existing = translators.get(key);
        if (existing != null) return existing;
        Translator created = Translation.getClient(new TranslatorOptions.Builder()
            .setSourceLanguage(source).setTargetLanguage(target).build());
        translators.put(key, created);
        return created;
    }

    /** Whether both packs are already on the device, so a session can promise offline use. */
    @ReactMethod
    public void isReady(String from, String to, Promise promise) {
        String source = resolve(from);
        String target = resolve(to);
        if (source == null || target == null) { promise.resolve(false); return; }
        RemoteModelManager manager = RemoteModelManager.getInstance();
        manager.isModelDownloaded(new TranslateRemoteModel.Builder(source).build())
            .addOnSuccessListener(hasSource -> {
                if (!hasSource) { promise.resolve(false); return; }
                manager.isModelDownloaded(new TranslateRemoteModel.Builder(target).build())
                    .addOnSuccessListener(promise::resolve)
                    .addOnFailureListener(error -> promise.resolve(false));
            })
            .addOnFailureListener(error -> promise.resolve(false));
    }

    /** Fetch the packs for one pair. Metered connections are allowed; the user asked for this. */
    @ReactMethod
    public void download(String from, String to, Promise promise) {
        String source = resolve(from);
        String target = resolve(to);
        if (source == null || target == null) {
            promise.reject("UNSUPPORTED", "On-device translation does not cover that language pair.");
            return;
        }
        translator(source, target)
            .downloadModelIfNeeded(new DownloadConditions.Builder().build())
            .addOnSuccessListener(ignored -> promise.resolve(true))
            .addOnFailureListener(error -> promise.reject("DOWNLOAD", "The offline language pack could not be downloaded."));
    }

    /** Translate one phrase. Fails rather than returning the input unchanged. */
    @ReactMethod
    public void translate(String text, String from, String to, Promise promise) {
        String source = resolve(from);
        String target = resolve(to);
        if (source == null || target == null) {
            promise.reject("UNSUPPORTED", "On-device translation does not cover that language pair.");
            return;
        }
        translator(source, target).translate(text)
            .addOnSuccessListener(promise::resolve)
            .addOnFailureListener(error -> promise.reject("TRANSLATE", "The offline translator could not handle that phrase."));
    }

    /** Release cached translators; each one holds a loaded model. */
    @ReactMethod
    public void release(Promise promise) {
        closeAll();
        promise.resolve(null);
    }

    private synchronized void closeAll() {
        for (Translator translator : translators.values()) translator.close();
        translators.clear();
    }

    @Override public void invalidate() {
        closeAll();
        super.invalidate();
    }

    @NonNull @Override public String toString() { return getName(); }
}
