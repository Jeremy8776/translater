import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const { TypingPreview, previewable } = sourceLoader()('src/services/typingPreview.ts');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const settle = async () => { await tick(); await tick(); };

/** Manually released translations and a hand-fired pause timer expose the races a phone would hit. */
function fixture() {
    const fast = [], accurate = [], updates = [], timers = [];
    const pending = calls => (text, from, to) => new Promise((resolve, reject) => calls.push({ text, from, to, resolve, reject }));
    const preview = new TypingPreview({
        fast: pending(fast), accurate: pending(accurate),
        onUpdate: line => updates.push(line && { ...line }),
        setTimer: run => { const timer = { run, live: true }; timers.push(timer); return timer; },
        clearTimer: timer => { timer.live = false; },
    });
    /** The typing pause elapses: fire the timer still armed, as the clock would. */
    const rest = () => timers.filter(timer => timer.live).forEach(timer => { timer.live = false; timer.run(); });
    return { preview, fast, accurate, updates, rest };
}
const type = (f, text) => f.preview.update(text, 'ENGLISH', 'CHINESE');

test('while one translation runs, only the newest text is translated next', async () => {
    const f = fixture();
    type(f, 'where'); type(f, 'where is'); type(f, 'where is the station');
    await tick();
    assert.equal(f.fast.length, 1);
    f.fast[0].resolve('哪里');
    await settle();
    assert.deepEqual(f.fast.map(call => call.text), ['where', 'where is the station']);
    f.fast[1].resolve('车站在哪里');
    await settle();
    assert.deepEqual(f.updates, [{ translated: '哪里', settled: false }, { translated: '车站在哪里', settled: false }]);
    assert.equal(f.accurate.length, 0, 'the slow engine waits for a pause');
});

test('after a pause the accurate translation replaces the fast one', async () => {
    const f = fixture();
    type(f, 'how many did you make');
    f.fast[0].resolve('你做了多少');
    await settle();
    f.rest();
    await tick();
    assert.deepEqual(f.accurate.map(call => [call.text, call.from, call.to]), [['how many did you make', 'ENGLISH', 'CHINESE']]);
    f.accurate[0].resolve(' 你做了几个？ ');
    await settle();
    assert.deepEqual(f.updates.at(-1), { translated: '你做了几个？', settled: true });
});

test('a slow result for old text never replaces a newer translation', async () => {
    const f = fixture();
    type(f, 'good');
    f.fast[0].resolve('好');
    await settle();
    f.rest();
    await tick();
    type(f, 'good morning');
    await tick();
    f.fast[1].resolve('早上好');
    await settle();
    f.accurate[0].resolve('好的');
    await settle();
    assert.deepEqual(f.updates.at(-1), { translated: '早上好', settled: false });
    // A fast result that arrives after the accurate one for the same text is dropped too.
    f.rest();
    await tick();
    type(f, 'good morning ');
    assert.equal(f.fast.length, 2, 'the same text is not translated again');
    f.accurate[1].resolve('早上好！');
    await settle();
    assert.deepEqual(f.updates.at(-1), { translated: '早上好！', settled: true });
});

test('text that moved on while the model was busy does not get its own slow run', async () => {
    const f = fixture();
    type(f, 'one'); f.rest(); await tick();
    type(f, 'one two'); f.rest(); await tick();
    type(f, 'one two three');
    assert.equal(f.accurate.length, 1);
    f.accurate[0].resolve('一');
    await settle();
    assert.equal(f.accurate.length, 1, 'the queued run was for text already replaced');
    f.rest(); await tick();
    assert.deepEqual(f.accurate.map(call => call.text), ['one', 'one two three']);
});

test('clearing the field clears the preview and drops what is still in flight', async () => {
    const f = fixture();
    type(f, 'see you tomorrow');
    f.fast[0].resolve('明天见');
    await settle();
    f.rest(); await tick();
    type(f, 'see you tomorrow then');
    await tick();
    type(f, '   ');
    f.fast[1].resolve('那明天见');
    f.accurate[0].resolve('明天见。');
    await settle();
    assert.deepEqual(f.updates, [{ translated: '明天见', settled: false }, null]);
    f.rest();
    assert.equal(f.accurate.length, 1, 'the pause timer was cancelled');
    // Typing again after a clear starts cleanly.
    type(f, 'hello');
    await tick();
    f.fast[2].resolve('你好');
    await settle();
    assert.deepEqual(f.updates.at(-1), { translated: '你好', settled: false });
});

test('a failed fast translation shows nothing and leaves the accurate pass to succeed', async () => {
    const f = fixture();
    type(f, 'braised pork');
    f.fast[0].reject(new Error('pack missing'));
    await settle();
    assert.deepEqual(f.updates, []);
    f.rest(); await tick();
    f.accurate[0].resolve('红烧肉');
    await settle();
    assert.deepEqual(f.updates, [{ translated: '红烧肉', settled: true }]);
});

test('sending takes the settled translation of exactly that text, finished or still running', async () => {
    const f = fixture();
    type(f, 'thank you ');
    assert.equal(f.preview.take('thank you', 'ENGLISH', 'CHINESE'), null, 'nothing before the pause');
    f.rest(); await tick();
    const taken = f.preview.take('thank you', 'ENGLISH', 'CHINESE');
    assert.equal(f.preview.take('thank you very much', 'ENGLISH', 'CHINESE'), null);
    assert.equal(f.preview.take('thank you', 'CHINESE', 'ENGLISH'), null);
    // The field empties on send; the translation already taken still arrives.
    f.preview.update('', 'ENGLISH', 'CHINESE');
    f.accurate[0].resolve('谢谢');
    assert.equal(await taken, '谢谢');
    assert.equal(f.preview.take('thank you', 'ENGLISH', 'CHINESE'), null);
    assert.equal(f.updates.at(-1), null);
});

test('a failed settled translation is taken as empty, so the send translates as usual', async () => {
    const f = fixture();
    type(f, 'thank you');
    f.rest(); await tick();
    f.accurate[0].reject(new Error('model busy'));
    assert.equal(await f.preview.take('thank you', 'ENGLISH', 'CHINESE'), '');
});

test('half-composed pinyin is not translated while typing Chinese', async () => {
    assert.equal(previewable('我想吃 hong', 'CHINESE'), '我想吃');
    assert.equal(previewable("ni'hao", 'zh-CN'), '');
    assert.equal(previewable('こんにちは ge', 'JAPANESE'), 'こんにちは');
    assert.equal(previewable('  where is it ', 'ENGLISH'), 'where is it');
    assert.equal(previewable('我有3个', 'CHINESE'), '我有3个');

    const f = fixture();
    const zh = text => f.preview.update(text, 'CHINESE', 'ENGLISH');
    zh('ni');
    await tick();
    assert.equal(f.fast.length, 0);
    zh('你');
    zh('你h'); zh('你ha'); zh('你hao');
    await tick();
    assert.deepEqual(f.fast.map(call => call.text), ['你']);
    zh('你好');
    f.fast[0].resolve('you');
    await settle();
    assert.deepEqual(f.fast.map(call => call.text), ['你', '你好']);
});

test('changing the direction translates the same text again', async () => {
    const f = fixture();
    f.preview.update('ok', 'ENGLISH', 'CHINESE');
    f.fast[0].resolve('好');
    await settle();
    f.preview.update('ok', 'ENGLISH', 'JAPANESE');
    await tick();
    assert.deepEqual(f.fast.map(call => call.to), ['CHINESE', 'JAPANESE']);
});
