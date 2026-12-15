import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { sourceLoader } from './load-source.mjs';

const require = createRequire(import.meta.url);
const manifest = require('../config/neural-voice.json');
const load = sourceLoader();
const { describeVoice, voiceGender, isNeuralVoice, speakerOf } = load('src/config/voiceNames.ts');
const { listSpeakers, preference, preferenceForSpeaker } = load('src/config/voiceChoice.ts');

/** The neural voice pack downloads 200 MB of models; every file must be pinned, sized and hashed before it is trusted. */
test('the neural voice manifest pins every file to an immutable address with a size and a SHA-256', () => {
    assert.match(manifest.id, /^neural-voices-/);
    const names = new Set();
    for (const file of manifest.files) {
        assert.match(file.name, /^[A-Za-z0-9][A-Za-z0-9._-]*$/, `${file.name} is a plain file name the installer accepts`);
        assert.ok(!names.has(file.name), `${file.name} is listed once`);
        names.add(file.name);
        assert.ok(Number.isInteger(file.bytes) && file.bytes > 0, `${file.name} has a size`);
        assert.match(file.sha256, /^[0-9a-f]{64}$/, `${file.name} has a SHA-256`);
        if (file.local) {
            // A voice made from one person's recordings is copied over USB, never fetched from anywhere.
            assert.equal(file.url, undefined, `${file.name} is local, so it has no address`);
            continue;
        }
        // Hugging Face files are pinned to a commit; the vocoder is a GitHub release asset, fixed by its hash.
        assert.match(file.url, /^https:\/\/(huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\/|github\.com\/k2-fsa\/sherpa-onnx\/releases\/download\/)/, `${file.name} is fetched over HTTPS from a pinned source`);
    }
    const total = manifest.files.filter(file => !file.local).reduce((sum, file) => sum + file.bytes, 0);
    assert.ok(total > 190e6 && total < 215e6, 'Settings says "about 200 MB"');
});

test('local files are never downloaded and only a voice of its own uses them', () => {
    const installer = readFileSync('native/recognition/RecognitionInstallerModule.java', 'utf8');
    assert.match(installer, /optBoolean\("local", false\)\) continue;/, 'the installer skips local files');
    const local = new Set(manifest.files.filter(file => file.local).map(file => file.name));
    const shared = manifest.voices.filter(voice => {
        const model = manifest.models[voice.model];
        return [model.model, model.vocoder].some(name => local.has(name));
    }).map(voice => voice.id);
    assert.deepEqual(shared, ['zh-neural-jeremy'], 'the downloaded voices never wait on a USB copy');
    const neural = readFileSync('native/speech/NeuralVoices.java', 'utf8');
    assert.ok(neural.includes('available(root, voice)'), 'a voice is listed only once its local files are on the phone');
});

test('every voice names a model whose files are all in the pack', () => {
    const files = new Set(manifest.files.map(file => file.name));
    for (const voice of manifest.voices) {
        const model = manifest.models[voice.model];
        assert.ok(model, `${voice.id} has a model`);
        for (const name of [model.model, model.tokens, model.lexicon, model.vocoder, voice.english, ...(model.rules ?? [])].filter(Boolean)) {
            assert.ok(files.has(name), `${voice.id} needs ${name}`);
        }
        assert.equal(model.kind === 'matcha', Boolean(model.vocoder), 'only a Matcha model has a vocoder');
        // English is phonemised by the app, so an English voice must name its pronunciation lexicon.
        assert.equal(voice.language === 'en', Boolean(voice.english), `${voice.id} lexicon`);
    }
});

test('every neural voice in the pack is named, gendered and marked in the picker, in its own language', () => {
    for (const voice of manifest.voices) {
        assert.ok(isNeuralVoice(voice.id), `${voice.id} carries its engine in its ID`);
        assert.ok(voice.id.startsWith(`${voice.language}-neural-`), `${voice.id} starts with its language, which is how a list is kept to one language`);
        assert.notEqual(voiceGender(voice.id), 'unknown', `${voice.id} is measured`);
        assert.match(describeVoice(voice.id).detail, /neural voice$/, `${voice.id} can be told from the phone's voices`);
        assert.equal(speakerOf(voice.id), voice.id, 'a neural voice is its own speaker');
    }
    assert.equal(describeVoice('en-neural-lena').detail, 'English · neural voice');
    assert.equal(describeVoice('zh-neural-chaowen').detail, 'Chinese · neural voice');
    assert.ok(!isNeuralVoice('en-us-x-iog-local') && !isNeuralVoice('cmn-cn-x-ccd-network'));
});

test('a chosen neural voice leads its list and the phone voices of the same gender follow, to say what it cannot', () => {
    const voices = preference({ 'en:female': 'en-neural-lena' }, 'en', 'female', false);
    assert.equal(voices[0], 'en-neural-lena');
    assert.equal(voices[1], 'en-us-x-iog-local');
    assert.deepEqual([...preference({ 'en:female': 'en-neural-lena' }, 'zh', 'female', false)].filter(isNeuralVoice), [], 'never in another language');
    assert.equal(preference({ 'zh:male': 'zh-neural-chaowen' }, 'zh', 'male', true)[0], 'zh-neural-chaowen', 'the cloud switch does not invent a cloud copy');
    assert.deepEqual([...preferenceForSpeaker('zh-neural-xiaolin', true)], ['zh-neural-xiaolin']);
    assert.ok(!preference({}, 'en', 'female', false).some(isNeuralVoice), 'never automatic: a neural voice speaks only when chosen');
});

test('installed neural voices sit in the short list beside the phone voices, under their own names', () => {
    const english = listSpeakers(['en-us-x-iog-local', 'en-neural-lena', 'en-in-x-ena-local'], false);
    const lena = english.find(speaker => speaker.key === 'en-neural-lena');
    assert.deepEqual([lena.name, lena.detail, lena.gender, lena.main, lena.cloudOnly], ['Lena', 'English · neural voice', 'female', true, false]);
    const chinese = listSpeakers(['cmn-cn-x-ccd-local', 'zh-neural-chaowen', 'zh-neural-xiaolin'], false);
    assert.deepEqual([...chinese].filter(speaker => speaker.main).map(speaker => speaker.name).sort(), ['大伟', '晓琳', '超文'].sort());
    assert.equal(chinese.find(speaker => speaker.key === 'zh-neural-chaowen').gender, 'male');
});

test('the build ships every native file and the manifest the neural voices need', () => {
    const plugin = readFileSync('plugins/with-translator-speech.cjs', 'utf8');
    for (const name of ['NeuralVoices.java', 'NeuralVoicePolicy.java', 'EnglishPhonemes.java']) assert.ok(plugin.includes(`'${name}'`), name);
    assert.ok(plugin.includes("'config/neural-voice.json'"));
    const installer = readFileSync('native/recognition/RecognitionInstallerModule.java', 'utf8');
    assert.ok(installer.includes('"neural-voice.json"') && installer.includes('"voice-models/"'), 'the installer knows the voice pack');
});
