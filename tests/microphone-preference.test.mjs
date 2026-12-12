import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

/** In-memory secure store; a failing store proves a preference never blocks a session. */
function load({ stored = null, failing = false } = {}) {
    const values = new Map(stored === null ? [] : [['microphone_processing', stored]]);
    const store = {
        getItemAsync: async key => { if (failing) throw new Error('locked'); return values.get(key) ?? null; },
        setItemAsync: async (key, value) => { if (failing) throw new Error('locked'); values.set(key, value); },
    };
    const { PreferencesService } = sourceLoader({
        'expo-secure-store': store,
        'react-native': { Platform: { OS: 'android' } },
        './sttService': { clampSilenceWindow: value => value, DEFAULT_SILENCE_WINDOW_MS: 30000 },
    })('src/services/preferencesService.ts');
    return { PreferencesService, values };
}

test('microphone processing defaults to speech input with the app canceller and remembers a valid choice', async () => {
    const { PreferencesService, values } = load();
    assert.equal(await PreferencesService.getMicrophoneProcessing(), 'speech');
    await PreferencesService.setMicrophoneProcessing('standard');
    assert.equal(values.get('microphone_processing'), 'standard');
    assert.equal(await PreferencesService.getMicrophoneProcessing(), 'standard');
    await PreferencesService.setMicrophoneProcessing('loudest');
    assert.equal(values.get('microphone_processing'), 'standard');
});

test('saving audio for replay is off by default and only a real true enables it', async () => {
    const { PreferencesService, values } = load();
    assert.equal(await PreferencesService.getRecordSessions(), false);
    await PreferencesService.setRecordSessions(true);
    assert.equal(await PreferencesService.getRecordSessions(), true);
    await PreferencesService.setRecordSessions('true');
    assert.equal(values.get('record_sessions'), 'false');
    assert.equal(await load({ failing: true }).PreferencesService.getRecordSessions(), false);
});

test('an unknown or unreadable stored choice falls back instead of failing', async () => {
    assert.equal(await load({ stored: 'beamformed' }).PreferencesService.getMicrophoneProcessing(), 'speech');
    const failing = load({ failing: true }).PreferencesService;
    assert.equal(await failing.getMicrophoneProcessing(), 'speech');
    await failing.setMicrophoneProcessing('standard');
});
