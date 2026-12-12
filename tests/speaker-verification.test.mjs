import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const load = () => sourceLoader()('src/services/speakerVerification.ts');

/** A vector pointing mostly along one axis, tilted by `drift` toward another. */
const voice = (axis, drift = 0, width = 8) =>
    Array.from({ length: width }, (_, index) => (index === axis ? 1 : index === (axis + 1) % width ? drift : 0));

test('identical voices score one and orthogonal voices score zero', () => {
    const { cosineSimilarity } = load();
    assert.equal(cosineSimilarity(voice(0), voice(0)), 1);
    assert.equal(cosineSimilarity(voice(0), voice(3)), 0);
});

test('loudness does not change the score, only direction does', () => {
    const { cosineSimilarity } = load();
    const quiet = [1, 2, 3];
    const loud = [10, 20, 30];
    assert.ok(Math.abs(cosineSimilarity(quiet, loud) - 1) < 1e-9);
});

test('comparing vectors of different length is refused rather than scored low', () => {
    const { cosineSimilarity } = load();
    assert.throws(() => cosineSimilarity([1, 2], [1, 2, 3]), /could not be compared/i);
});

test('a profile is the unit-length average of its samples', () => {
    const { buildVoiceprint } = load();
    const print = buildVoiceprint([voice(0, 0.1), voice(0, 0.2), voice(0, 0.15)], 1000);
    const magnitude = Math.sqrt(print.vector.reduce((total, value) => total + value * value, 0));
    assert.ok(Math.abs(magnitude - 1) < 1e-9, 'the profile is normalised');
    assert.equal(print.samples, 3);
    assert.equal(print.createdAt, 1000);
});

test('an enrolment capturing two different voices is refused', () => {
    const { buildVoiceprint } = load();
    assert.throws(() => buildVoiceprint([voice(0), voice(4), voice(0)], 0), /did not sound like the same voice/i);
});

test('an empty enrolment is refused', () => {
    const { buildVoiceprint } = load();
    assert.throws(() => buildVoiceprint([], 0), /no voice samples/i);
});

test('an unenrolled verifier resolves nothing rather than guessing', () => {
    const { SpeakerVerifier } = load();
    const verifier = new SpeakerVerifier(null);
    assert.equal(verifier.enrolled, false);
    assert.equal(verifier.identify(voice(0)), null);
});

test('the wearer is recognised and a different voice is rejected', () => {
    const { SpeakerVerifier, buildVoiceprint } = load();
    const verifier = new SpeakerVerifier(buildVoiceprint([voice(0, 0.1), voice(0, 0.12)], 0));
    assert.equal(verifier.identify(voice(0, 0.1)), true);
    assert.equal(verifier.identify(voice(4)), false);
});

test('a held speaker survives a marginal score instead of flapping mid-sentence', () => {
    const { SpeakerVerifier } = load();
    // A profile on one axis; a probe tilted enough to land inside the hysteresis band.
    const verifier = new SpeakerVerifier({ vector: voice(0), samples: 3, createdAt: 0 }, { threshold: 0.9, margin: 0.2 });
    assert.equal(verifier.identify(voice(0)), true, 'clearly the wearer');
    // cos of this probe against the profile sits between 0.7 and 0.9.
    const marginal = [0.8, 0.6, 0, 0, 0, 0, 0, 0];
    assert.equal(verifier.identify(marginal), true, 'attribution is held through the band');
    assert.equal(verifier.identify(voice(4)), false, 'a clear miss still flips it');
    assert.equal(verifier.identify(marginal), null, 'unheld, the same marginal score is unresolved');
});

test('a new turn does not inherit the previous speakers attribution', () => {
    const { SpeakerVerifier } = load();
    const verifier = new SpeakerVerifier({ vector: voice(0), samples: 3, createdAt: 0 }, { threshold: 0.9, margin: 0.2 });
    verifier.identify(voice(0));
    verifier.reset();
    assert.equal(verifier.identify([0.8, 0.6, 0, 0, 0, 0, 0, 0]), null);
});

test('replacing the profile clears any held attribution', () => {
    const { SpeakerVerifier } = load();
    const verifier = new SpeakerVerifier({ vector: voice(0), samples: 3, createdAt: 0 }, { threshold: 0.9, margin: 0.2 });
    verifier.identify(voice(0));
    verifier.setProfile({ vector: voice(2), samples: 3, createdAt: 0 });
    assert.equal(verifier.identify([0.8, 0.6, 0, 0, 0, 0, 0, 0]), false);
});

test('coherence reports agreement between samples', () => {
    const { enrolmentCoherence } = load();
    assert.equal(enrolmentCoherence([voice(0)]), 1, 'a single sample cannot disagree');
    assert.ok(enrolmentCoherence([voice(0, 0.1), voice(0, 0.12)]) > 0.9);
    assert.ok(enrolmentCoherence([voice(0), voice(4)]) < 0.1);
});

/** Load the profile store over a fake credential store. */
function profileStore(seed = {}) {
    const state = { ...seed };
    const load = sourceLoader({
        'expo-secure-store': {
            getItemAsync: async key => (key in state ? state[key] : null),
            setItemAsync: async (key, value) => { state[key] = value; },
            deleteItemAsync: async key => { delete state[key]; },
        },
        'react-native': { Platform: { OS: 'android' } },
    });
    return { state, SpeakerProfileService: load('src/services/speakerProfileService.ts').SpeakerProfileService };
}

const wideVector = length => Array.from({ length }, (_, index) => index / length);

test('a saved profile is read back intact', async () => {
    const store = profileStore();
    const profile = { vector: wideVector(64), samples: 3, createdAt: 1234 };
    await store.SpeakerProfileService.save(profile);
    const loaded = await store.SpeakerProfileService.load();
    assert.equal(loaded.samples, 3);
    assert.equal(loaded.createdAt, 1234);
    assert.equal(loaded.vector.length, 64);
});

test('no stored profile reads as absent rather than failing', async () => {
    assert.equal(await profileStore().SpeakerProfileService.load(), null);
});

test('a corrupt profile reads as absent so a session re-enrols', async () => {
    const store = profileStore({ voiceprint_v1: 'not json at all' });
    assert.equal(await store.SpeakerProfileService.load(), null);
});

test('a profile from an incompatible embedding model is rejected', async () => {
    const { SpeakerProfileService } = profileStore();
    assert.equal(SpeakerProfileService.parse(JSON.stringify({ vector: [1, 2, 3], samples: 1, createdAt: 0 })), null,
        'a short vector cannot have come from the expected model');
    assert.equal(SpeakerProfileService.parse(JSON.stringify({ vector: 'nope' })), null);
});

test('a vector containing non-finite numbers is rejected', async () => {
    const { SpeakerProfileService } = profileStore();
    const broken = wideVector(64);
    broken[10] = null;
    assert.equal(SpeakerProfileService.parse(JSON.stringify({ vector: broken })), null);
});

test('clearing removes the stored profile', async () => {
    const store = profileStore();
    await store.SpeakerProfileService.save({ vector: wideVector(64), samples: 2, createdAt: 1 });
    await store.SpeakerProfileService.clear();
    assert.equal(await store.SpeakerProfileService.load(), null);
});

/** Load the embedding bridge over a fake native module. */
function embeddingHarness(native) {
    const load = sourceLoader({ 'react-native': { Platform: { OS: 'android' }, NativeModules: native ? { SpeakerEmbedding: native } : {} } });
    return load('src/services/speakerEmbeddingService.ts').SpeakerEmbeddingService;
}

const speech = length => new Array(length).fill(0.1);

test('voice matching reports unavailable rather than failing without the module', async () => {
    const service = embeddingHarness(null);
    assert.equal(service.available(), false);
    assert.equal(await service.isLoaded(), false);
    await assert.rejects(service.measure(speech(20000)), /updated Android build/i);
});

test('audio too short to judge is refused before it reaches native', async () => {
    let calls = 0;
    const service = embeddingHarness({ compute: async () => { calls++; return [1, 2, 3]; } });
    await assert.rejects(service.measure(speech(4000)), /too short/i);
    assert.equal(calls, 0, 'a meaningless vector would give a confident wrong answer');
});

test('a measured voice comes back as numbers', async () => {
    const service = embeddingHarness({ compute: async () => [0.5, -0.25, 0.75] });
    assert.deepEqual([...await service.measure(speech(20000))], [0.5, -0.25, 0.75]);
});

test('an empty native result is an error rather than an unusable profile', async () => {
    const service = embeddingHarness({ compute: async () => [] });
    await assert.rejects(service.measure(speech(20000)), /could not be measured/i);
});

test('loading reports the vector width so profiles can be validated against it', async () => {
    const service = embeddingHarness({ compute: async () => [1], load: async () => 192 });
    assert.equal(await service.load('/data/voice.onnx'), 192);
});
