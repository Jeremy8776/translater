import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { preference, preferenceForSpeaker, listSpeakers, automaticSpeaker, variants, AUTOMATIC } = sourceLoader()('src/config/voiceChoice.ts');
const list = value => [...value];

const settings = { 'en:female': 'en-us-x-sfg', 'en:male': 'en-us-x-tpd-local', 'zh:female': 'cmn-cn-x-ccc-network' };

test('a judged speaker gets the voice picked for them, ahead of the automatic ones', () => {
    assert.equal(preference(settings, 'en', 'male', false)[0], 'en-us-x-tpd-local', 'an ID stored by an older build is still that speaker');
    assert.equal(preference(settings, 'en', 'female', false)[0], 'en-us-x-sfg-local');
    assert.ok(preference(settings, 'en', 'male', false).includes('en-us-x-iol-local'), 'automatic picks follow, in case the choice was uninstalled');
});

test('with the cloud switch off, nothing that needs a network is ever asked for', () => {
    for (const gender of ['male', 'female', undefined]) for (const language of ['en', 'zh']) {
        assert.ok(preference(settings, language, gender, false).every(id => !/network/.test(id)), `${language} ${gender}`);
    }
});

test('with the cloud switch on, each speaker is tried in the cloud and then on the phone, so losing the network keeps the person', () => {
    const voices = preference(settings, 'zh', 'female', true);
    assert.deepEqual(list(voices.slice(0, 2)), ['cmn-cn-x-ccc-network', 'cmn-cn-x-ccc-local']);
    for (let index = 0; index < voices.length; index++) {
        if (/-network$/.test(voices[index])) assert.equal(voices[index + 1], voices[index].replace('-network', '-local'));
    }
});

test('a clause with no verdict still uses a chosen voice, not the phone default', () => {
    // The bug this covers: the choice was looked up by gender, so an unjudged clause passed no choice at all and
    // native fell through to en-US-language. Settings appeared to be ignored exactly as often as pitch abstained.
    assert.equal(preference(settings, 'en', undefined, false)[0], 'en-us-x-sfg-local');
    assert.deepEqual(list(preference({}, 'en', undefined, false)), list(preference({}, 'en', 'female', false)));
});

test('choosing nothing gives the automatic picks for that gender and language only', () => {
    assert.equal(preference({}, 'en', 'male', false)[0], 'en-us-x-iol-local');
    assert.equal(preference({}, 'en', 'female', false)[0], 'en-us-x-iog-local');
    assert.equal(preference({}, 'zh', 'male', false)[0], 'cmn-cn-x-ccd-local');
    assert.ok(preference({}, 'zh', 'female', false).every(id => id.startsWith('cmn-')), 'no English voice is asked to speak Chinese');
    assert.ok(preference({}, 'en', 'male', false).every(id => id.startsWith('en-')));
});

test('a language with no choices or measured voices asks for nothing, leaving the phone default', () => {
    assert.deepEqual(list(preference(settings, 'ja', 'male', false)), []);
    assert.deepEqual(list(preference({ 'en:female': 'cmn-cn-x-ccc' }, 'en', 'female', false)).filter(id => id.startsWith('cmn')), [], 'a choice in the wrong language is ignored');
});

test('a speaker is one person under every ID the engine has for them', () => {
    assert.deepEqual(list(variants('en-us-x-iog', true)), ['en-us-x-iog-network', 'en-us-x-iog-local', 'en-US-language']);
    assert.deepEqual(list(variants('en-us-x-iog', false)), ['en-us-x-iog-local', 'en-US-language']);
    assert.deepEqual(list(variants('en-US-SMTf00', true)), ['en-US-SMTf00'], 'a voice that is not one of a pair is only itself');
    assert.deepEqual(list(preferenceForSpeaker('en-gb-x-rjs-network', false)), ['en-gb-x-rjs-local']);
    assert.deepEqual(list(preferenceForSpeaker('', true)), []);
});

const S24 = ['en-us-x-iog-local', 'en-us-x-iog-network', 'en-US-language', 'en-us-x-iol-local', 'en-gb-x-rjs-local', 'en-gb-x-rjs-network',
    'en-au-x-aub-local', 'en-in-x-ena-network', 'en-zz-x-new-local'];

test('the picker lists each person once, short list first, however many IDs they have', () => {
    const speakers = listSpeakers(S24, false);
    assert.deepEqual(list(speakers.map(speaker => speaker.key)).sort(), ['en-au-x-aub', 'en-gb-x-rjs', 'en-us-x-iog', 'en-us-x-iol', 'en-zz-x-new']);
    assert.equal(new Set(speakers.map(speaker => speaker.name)).size, speakers.length, 'no name appears twice');
    assert.deepEqual(list(speakers.filter(speaker => speaker.main).map(speaker => speaker.name)).sort(), ['Grace', 'Leo', 'Rupert']);
    assert.equal(speakers.find(speaker => speaker.key === 'en-au-x-aub').main, false, 'other accents wait under More voices');
    assert.equal(speakers.find(speaker => speaker.key === 'en-zz-x-new').main, false, 'an unmeasured voice never crowds the short list');
});

test('a speaker with no copy on the phone is offered only with the cloud switch on', () => {
    assert.equal(listSpeakers(S24, false).some(speaker => speaker.key === 'en-in-x-ena'), false);
    const priya = listSpeakers(S24, true).find(speaker => speaker.key === 'en-in-x-ena');
    assert.equal(priya.cloudOnly, true);
    assert.match(priya.detail, /cloud only/);
    assert.equal(listSpeakers(S24, true).find(speaker => speaker.key === 'en-us-x-iog').cloudOnly, false);
});

test('a language with none of the main accents still has a short list', () => {
    assert.ok(listSpeakers(['fr-fr-x-vlf-local', 'fr-fr-x-frb-local'], false).every(speaker => speaker.main));
});

test('Settings can say who automatic is on this phone', () => {
    const speakers = listSpeakers(S24, true);
    assert.equal(automaticSpeaker(speakers, 'en', 'female').name, 'Grace');
    assert.equal(automaticSpeaker(speakers, 'en', 'male').name, 'Leo');
    assert.equal(automaticSpeaker(listSpeakers(['en-gb-x-rjs-local'], false), 'en', 'male').name, 'Rupert', 'the first installed pick, not the first in the table');
    assert.equal(automaticSpeaker(speakers, 'zh', 'male'), undefined);
});

test('every automatic pick is a measured voice of the gender it is listed under', () => {
    const { voiceGender } = sourceLoader()('src/config/voiceNames.ts');
    for (const gender of ['female', 'male']) for (const key of AUTOMATIC[gender]) assert.equal(voiceGender(key), gender, key);
});
