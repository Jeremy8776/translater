import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { LiveCaption } = sourceLoader()('src/services/liveCaption.ts');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const languages = { self: 'ENGLISH', other: 'CHINESE' };

/** Manually released translations expose the ordering races a phone would hit. */
function fixture() {
    const calls = [];
    const updates = [];
    const caption = new LiveCaption(
        (text, from, to) => new Promise((resolve, reject) => calls.push({ text, from, to, resolve, reject })),
        languages,
        // Copy out of the loader's realm so deepEqual compares values, not prototypes.
        lines => updates.push(Array.from(lines, line => ({ ...line }))),
    );
    return { caption, calls, updates };
}

test('while a translation runs, only the newest words are translated next', async () => {
    const f = fixture();
    f.caption.update('where');
    f.caption.update('where is');
    f.caption.update('where is the station');
    await tick();
    assert.equal(f.calls.length, 1);
    f.calls[0].resolve('哪里');
    await tick(); await tick();
    assert.deepEqual(f.calls.map(call => call.text), ['where', 'where is the station']);
    f.calls[1].resolve('车站在哪里');
    await tick(); await tick();
    assert.equal(f.updates.at(-1)[0].translated, '车站在哪里');
    assert.equal(f.updates.at(-1)[0].to, 'CHINESE');
});

test('a committed phrase clears the caption and drops the translation still in flight', async () => {
    const f = fixture();
    f.caption.update('good morning everyone');
    await tick();
    f.caption.clear();
    f.calls[0].resolve('大家早上好');
    await tick(); await tick();
    assert.deepEqual(f.updates, [[]]);
});

test('mixed speech is captioned per language, each in its own direction', async () => {
    const f = fixture();
    f.caption.update('are you hungry 我不饿');
    await tick();
    assert.deepEqual(f.calls.map(call => [call.text, call.to]), [['are you hungry', 'CHINESE'], ['我不饿', 'ENGLISH']]);
    f.calls[0].resolve('你饿吗'); f.calls[1].resolve("I'm not hungry");
    await tick(); await tick();
    assert.deepEqual(f.updates.at(-1).map(line => line.translated), ['你饿吗', "I'm not hungry"]);
});

test('a failed live translation keeps the original on screen without throwing', async () => {
    const f = fixture();
    f.caption.update('see you tomorrow');
    await tick();
    f.calls[0].reject(new Error('pack missing'));
    await tick(); await tick();
    assert.deepEqual(f.updates.at(-1), [{ text: 'see you tomorrow', translated: '', from: 'ENGLISH', to: 'CHINESE' }]);
    f.caption.update('   ');
    await tick();
    assert.equal(f.calls.length, 1);
});
