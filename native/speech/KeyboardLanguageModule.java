package com.translater.speech;

import android.content.Context;
import android.os.LocaleList;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.UIManager;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.uimanager.UIManagerHelper;
import java.util.Locale;

/**
 * Asks the keyboard for the typing language's layout when Type switches between English and Chinese.
 *
 * Android does not let an app change the user's keyboard. It can only describe the field, in two ways:
 * - EditorInfo.hintLocales, the standard hint. Gboard honours it; Samsung Keyboard never reads it.
 * - privateImeOptions "fieldLanguage=zh_CN". Samsung Keyboard 5.9.30.97 parses its private options as
 *   key=value pairs, splits this value on "_" into language and country, and switches to that language
 *   only if the user has it enabled (found by disassembling the keyboard on the S24; undocumented).
 *
 * Invariants: runs on the UI thread; the keyboard is restarted only when the hint or option actually
 * changes, so focusing the field repeatedly never flickers it; any failure leaves the field as it was.
 */
public final class KeyboardLanguageModule extends ReactContextBaseJavaModule {
    private final ReactApplicationContext context;

    public KeyboardLanguageModule(ReactApplicationContext context) {
        super(context);
        this.context = context;
    }

    @Override public String getName() { return "KeyboardLanguage"; }

    /** Hint a BCP 47 language (for example "zh-CN") on the text field with this React tag. */
    @ReactMethod public void set(int tag, String languageTag) {
        UiThreadUtil.runOnUiThread(() -> {
            try {
                UIManager manager = UIManagerHelper.getUIManagerForReactTag(context, tag);
                View view = manager == null ? null : manager.resolveView(tag);
                if (!(view instanceof EditText)) return;
                EditText field = (EditText) view;
                LocaleList wanted = new LocaleList(Locale.forLanguageTag(languageTag));
                String samsung = "fieldLanguage=" + languageTag.replace('-', '_');
                if (wanted.equals(field.getImeHintLocales()) && samsung.equals(field.getPrivateImeOptions())) return;
                field.setImeHintLocales(wanted);
                field.setPrivateImeOptions(samsung);
                InputMethodManager keyboard = (InputMethodManager) context.getSystemService(Context.INPUT_METHOD_SERVICE);
                if (keyboard != null) keyboard.restartInput(field);
            } catch (RuntimeException ignored) {
                // A field that has gone, or a keyboard that refuses, keeps its current layout.
            }
        });
    }
}
