import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

function service(stored = {}) {
    const store = { ...stored };
    const load = sourceLoader({
        'expo-secure-store': {
            getItemAsync: async key => (key in store ? store[key] : null),
            setItemAsync: async (key, value) => { store[key] = value; },
            deleteItemAsync: async key => { delete store[key]; },
        },
        'react-native': { Platform: { OS: 'android' }, NativeModules: {}, NativeEventEmitter: class { addListener() { return { remove() {} }; } } },
        // Reached only because the preferences module shares a file with the pause length, which the speech
        // service defines; none of these boundaries are used by the voice settings themselves.
        'expo-av': { Audio: {} },
        'expo-speech': {},
        '@react-native-voice/voice': {},
    });
    const module = load('src/services/preferencesService.ts');
    return { ...module, store };
}

test('a choice is stored as the speaker, whichever of their voices was picked', async () => {
    const { PreferencesService } = service();
    await PreferencesService.setChosenVoice('en', 'female', 'en-us-x-sfg-network');
    await PreferencesService.setVoiceSetting('turns:self', 'en-GB-language');
    const chosen = await PreferencesService.getChosenVoices();
    assert.equal(chosen['en:female'], 'en-us-x-sfg');
    assert.equal(chosen['turns:self'], 'en-gb-x-gba', 'a locale default is the speaker it really is');
    await PreferencesService.setChosenVoice('en', 'female', '');
    assert.equal((await PreferencesService.getChosenVoices())['en:female'], undefined, 'clearing returns to automatic');
});

test('cloud voices are off until switched on, and the switch is remembered', async () => {
    const { PreferencesService } = service();
    assert.equal(await PreferencesService.getCloudVoices(), false);
    await PreferencesService.setCloudVoices(true);
    assert.equal(await PreferencesService.getCloudVoices(), true);
    await PreferencesService.setCloudVoices(false);
    assert.equal(await PreferencesService.getCloudVoices(), false);
    assert.equal(await service({ cloud_voices: 'yes please' }).PreferencesService.getCloudVoices(), false, 'only an explicit true turns it on');
});

test('stored rubbish never breaks the voice settings', async () => {
    assert.deepEqual({ ...await service({ chosen_voices: 'not json' }).PreferencesService.getChosenVoices() }, {});
    assert.deepEqual({ ...await service({ chosen_voices: '["a list"]' }).PreferencesService.getChosenVoices() }, {});
});
