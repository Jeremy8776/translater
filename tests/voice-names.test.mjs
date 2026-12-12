import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { describeVoice, describeVoices, voiceGender, speakerOf } = sourceLoader()('src/config/voiceNames.ts');

test('measured Google voices keep their name and gender, whatever the engine suffix', () => {
    assert.equal(describeVoice('en-us-x-iog-local').name, 'Grace');
    assert.equal(voiceGender('en-us-x-iog-local'), 'female');
    assert.equal(describeVoice('en-us-x-iol-local').name, 'Leo');
    assert.equal(voiceGender('en-us-x-iol-local'), 'male');
    assert.equal(describeVoice('cmn-cn-x-ccd-local').name, '大伟');
    assert.equal(voiceGender('cmn-cn-x-ccd-local'), 'male');
    // The same voice offered over the network is the same person.
    assert.equal(describeVoice('en-us-x-iog-network').name, 'Grace');
    // A locale default measured identical to a named voice is that speaker, not a second person.
    assert.equal(describeVoice('en-GB-language').name, 'Amelia');
    assert.equal(speakerOf('en-US-language'), 'en-us-x-iog');
    assert.equal(speakerOf('en-us-x-iog-network'), 'en-us-x-iog');
    assert.equal(speakerOf('zh-CN-language'), 'zh-CN-language', 'a default with no measured twin stays itself');
});

test('gender comes from measurement, not from the name I first guessed', () => {
    // These four were named wrongly by ear and corrected by pitch: 109 to 143 Hz is male, 189 to 231 female.
    assert.equal(voiceGender('en-gb-x-gbb-local'), 'male');
    assert.equal(voiceGender('en-gb-x-gbd-local'), 'male');
    assert.equal(voiceGender('cmn-cn-x-cce-local'), 'male');
    assert.equal(voiceGender('en-gb-x-gbg-local'), 'female');
    assert.equal(voiceGender('en-us-x-iob-local'), 'female');
    assert.equal(voiceGender('cmn-cn-x-ccc-local'), 'female');
});

test('every English and Chinese voice the S24 offers is measured, including the regional ones', () => {
    for (const id of ['en-au-x-aub-local', 'en-in-x-end-local', 'en-ng-x-tfn-local', 'en-AU-language']) {
        assert.notEqual(voiceGender(id), 'unknown', `${id} should be measured`);
    }
    assert.equal(voiceGender('en-au-x-aub-local'), 'male');   // 141 Hz
    assert.equal(voiceGender('en-au-x-auc-local'), 'female'); // 210 Hz
    assert.equal(voiceGender('en-in-x-end-network'), 'male'); // 135 Hz, the cloud copy of the same speaker
});

test('a voice the table has not met is named but never assigned a gender', () => {
    assert.equal(voiceGender('fr-fr-x-vlf-local'), 'unknown');
    const label = describeVoice('fr-fr-x-vlf-local');
    assert.ok(label.name.length > 0);
    assert.match(label.detail, /French/);
});

test('a Samsung voice states its gender in its ID, so it needs no measurement', () => {
    assert.equal(voiceGender('en-US-SMTf00'), 'female');
    assert.equal(voiceGender('zh_CN_SMTm02'), 'male');
});

test('the same voice offered offline and in the cloud keeps one name, and every other name is unique', () => {
    const ids = ['en-us-x-iog-local', 'en-us-x-iog-network', 'fr-fr-x-vlf-local', 'fr-fr-x-frb-local', 'fr-fr-x-frd-network'];
    const labels = describeVoices(ids);
    assert.equal(labels[0].name, 'Grace');
    assert.equal(labels[1].name, 'Grace', 'the cloud version is the same person; the list it sits in says so');
    const unmeasured = labels.slice(2).map(label => label.name);
    assert.equal(new Set(unmeasured).size, unmeasured.length, 'voices without a measurement never share a name');
    assert.ok(!unmeasured.includes('Grace'), 'a pool name never collides with a measured one');
});

test('a voice is described by language and accent, not pitch, and names never repeat', () => {
    assert.equal(describeVoice('en-us-x-iog-local').detail, 'English, US');
    assert.equal(describeVoice('en-in-x-ena-network').detail, 'English, India · cloud only');
    const labels = describeVoices(['fr-fr-x-vlf-local', 'fr-fr-x-frb-local', 'en-us-x-iog-local']);
    assert.equal(labels[2].name, 'Grace');
    assert.equal(new Set(labels.map(label => label.name)).size, 3, 'no two voices share a label');
});
