import { findNodeHandle, NativeModules, Platform } from 'react-native';

type Field = Parameters<typeof findNodeHandle>[0];

/**
 * Ask the keyboard for the layout of the language being typed (native KeyboardLanguage).
 *
 * An app cannot switch the user's keyboard; it can only describe the field. Natively this sets both the
 * standard language hint (Gboard) and Samsung Keyboard's private "fieldLanguage" option; either keyboard
 * changes layout only when the user has that language enabled in it. Does nothing off Android, without the
 * native module, or before the field exists.
 */
export function setKeyboardLanguage(field: Field | null, locale: string): void {
    if (Platform.OS !== 'android' || !field || typeof NativeModules.KeyboardLanguage?.set !== 'function') return;
    const tag = findNodeHandle(field);
    if (tag != null) NativeModules.KeyboardLanguage.set(tag, locale);
}
