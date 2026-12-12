import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

function keyboard({ os = 'android', native = true } = {}) {
    const calls = [];
    const load = sourceLoader({
        'react-native': {
            Platform: { OS: os },
            NativeModules: native ? { KeyboardLanguage: { set: (tag, locale) => calls.push([tag, locale]) } } : {},
            findNodeHandle: field => field.tag ?? null,
        },
    });
    return { setKeyboardLanguage: load('src/services/keyboardLanguage.ts').setKeyboardLanguage, calls };
}

test('the typing language is hinted on the field the keyboard is attached to', () => {
    const h = keyboard();
    h.setKeyboardLanguage({ tag: 42 }, 'zh-CN');
    h.setKeyboardLanguage({ tag: 42 }, 'en-US');
    assert.deepEqual(h.calls, [[42, 'zh-CN'], [42, 'en-US']]);
});

test('no field yet, no native module, or another platform leaves the keyboard alone', () => {
    const missingField = keyboard();
    missingField.setKeyboardLanguage(null, 'zh-CN');
    missingField.setKeyboardLanguage({ tag: null }, 'zh-CN');
    assert.deepEqual(missingField.calls, []);
    assert.doesNotThrow(() => keyboard({ native: false }).setKeyboardLanguage({ tag: 42 }, 'zh-CN'));
    const web = keyboard({ os: 'web' });
    web.setKeyboardLanguage({ tag: 42 }, 'zh-CN');
    assert.deepEqual(web.calls, []);
});
