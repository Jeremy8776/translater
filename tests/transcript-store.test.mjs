import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

/** A fake documents folder: file name to content, with the calls the real adapter makes. */
function disk() {
    const files = new Map();
    class File {
        constructor(directory, name) { this.name = name; }
        get exists() { return files.has(this.name); }
        async text() { return files.get(this.name); }
        create() { if (files.has(this.name)) throw new Error('exists'); files.set(this.name, ''); }
        write(content) { if (!files.has(this.name)) throw new Error('missing'); files.set(this.name, content); }
        delete() { files.delete(this.name); }
        move(target) { if (files.has(target.name)) throw new Error('exists'); files.set(target.name, files.get(this.name)); files.delete(this.name); }
    }
    return { files, mock: { 'expo-file-system': { File, Paths: { document: {} } } } };
}

/** The module runs in its own context, so its arrays are compared by content. */
const same = (actual, expected, message) => assert.deepEqual([...actual], expected, message);

const scope = { listen: true, selfLanguage: 'ENGLISH', otherLanguage: 'CHINESE' };
const entry = (id, extra = {}) => ({ id, original: '吃饭了', translated: 'Dinner is ready.', isSelf: false, from: 'CHINESE', to: 'ENGLISH', directedBy: 'language', status: 'complete', ...extra });

/** A keeper over an in-memory store, with a timer the test fires by hand. */
function harness(options = {}) {
    const store = { texts: [], writes: 0, removed: 0 };
    const timers = [], lines = [];
    const { TranscriptKeeper, parseTranscript, serialiseTranscript, MAX_KEPT } = sourceLoader(disk().mock)('src/services/transcriptStore.ts');
    const files = {
        read: async () => { if (options.unreadable) throw new Error('io'); return store.texts; },
        write: async text => { if (options.full) throw new Error('disk full'); store.writes++; store.texts = [text]; },
        remove: async () => { store.removed++; store.texts = []; },
    };
    const keeper = new TranscriptKeeper(files, {
        now: () => 5000, report: line => lines.push(line),
        schedule: callback => { const timer = { callback, cancelled: false }; timers.push(timer); return () => { timer.cancelled = true; }; },
    });
    const fire = async () => { for (const timer of timers.splice(0)) if (!timer.cancelled) timer.callback(); await keeper.flush(); };
    return { keeper, store, lines, timers, fire, parseTranscript, serialiseTranscript, MAX_KEPT };
}

test('a conversation written during a session is read back after a restart, in the same mode and languages', async () => {
    const first = harness();
    first.keeper.update(scope, [entry('phrase-1-900'), entry('phrase-2-950', { isSelf: true, voiceGender: 'female', speakerId: 'A', speakerConfidence: 'stable' })]);
    await first.fire();
    const second = harness();
    second.store.texts = first.store.texts;
    const kept = await second.keeper.restore(scope);
    assert.equal(kept.length, 2);
    same(kept.map(item => item.translated), ['Dinner is ready.', 'Dinner is ready.']);
    same([kept[1].isSelf, kept[1].voiceGender, kept[1].speakerId, kept[1].speakerConfidence], [true, 'female', 'A', 'stable']);
    same(await second.keeper.restore({ ...scope, listen: false }), [], 'a Listen transcript is not shown in Face to face');
    same(await second.keeper.restore({ ...scope, otherLanguage: 'JAPANESE' }), [], 'nor under another language pair');
});

test('a transcript saved by the removed Speaker mode opens in Face to face, never in Listen, and survives until replaced', async () => {
    const face = { listen: false, selfLanguage: 'ENGLISH', otherLanguage: 'CHINESE' };
    const old = harness();
    old.keeper.update(face, [entry('phrase-1-900', { isSelf: true, original: 'Two coffees, please.', translated: '请来两杯咖啡。', from: 'ENGLISH', to: 'CHINESE' })]);
    await old.fire();
    const stored = old.store.texts.map(text => JSON.stringify({ ...JSON.parse(text), speaker: true }));
    const next = harness();
    next.store.texts = stored;
    same(await next.keeper.restore({ ...face, listen: true }), [], 'the app opens in Listen, which does not show it');
    // An empty Listen screen is not a change worth writing, so opening the app keeps the file.
    next.keeper.update({ ...face, listen: true }, []);
    await next.fire();
    assert.deepEqual([next.store.writes, next.store.removed], [0, 0]);
    same((await next.keeper.restore(face)).map(item => item.original), ['Two coffees, please.']);
});

test('kept entries get new ids, so a new phrase can never overwrite an old line', async () => {
    const h = harness();
    h.keeper.update(scope, [entry('phrase-1-900'), entry('phrase-2-950')]);
    await h.fire();
    const kept = await h.keeper.restore(scope);
    same(kept.map(item => item.id), ['kept-5000-0', 'kept-5000-1']);
});

test('a line still translating when the app died is kept as failed, never left pending', async () => {
    const h = harness();
    h.keeper.update(scope, [entry('a'), entry('b', { status: 'pending', translated: '' })]);
    await h.fire();
    same((await h.keeper.restore(scope)).map(item => item.status), ['complete', 'failed']);
});

test('quick changes become one write of the latest transcript', async () => {
    const h = harness();
    h.keeper.update(scope, [entry('a')]);
    h.keeper.update(scope, [entry('a'), entry('b')]);
    h.keeper.update(scope, [entry('a'), entry('b'), entry('c')]);
    assert.equal(h.timers.length, 1, 'one timer, however many lines arrive');
    await h.fire();
    assert.equal(h.store.writes, 1);
    assert.equal(h.parseTranscript(h.store.texts[0]).entries.length, 3);
});

test('Stop writes at once, without waiting for the timer', async () => {
    const h = harness();
    h.keeper.update(scope, [entry('a')]);
    await h.keeper.flush();
    assert.equal(h.store.writes, 1);
    await h.fire();
    assert.equal(h.store.writes, 1, 'the cancelled timer does not write again');
});

test('an empty transcript never replaces a kept one, and showing the kept one is not a change', async () => {
    const h = harness();
    h.keeper.update(scope, [entry('a')]);
    await h.fire();
    h.keeper.update(scope, []);
    const kept = await h.keeper.restore(scope);
    h.keeper.update(scope, kept);
    await h.fire();
    assert.equal(h.store.writes, 1);
    assert.equal((await h.keeper.restore(scope)).length, 1);
});

test('Clear conversation deletes the kept transcript, including a write still waiting', async () => {
    const h = harness();
    h.keeper.update(scope, [entry('a')]);
    await h.fire();
    h.keeper.update(scope, [entry('a'), entry('b')]);
    await h.keeper.clear();
    await h.fire();
    assert.equal(h.store.removed, 1);
    same(h.store.texts, []);
    same(await h.keeper.restore(scope), []);
});

test('nothing read back is trusted: damaged files and malformed entries are dropped', async () => {
    const h = harness();
    for (const bad of ['', 'not json', 'null', '[]', '{"version":2,"entries":[]}', '{"version":1,"entries":{}}']) assert.equal(h.parseTranscript(bad), null, bad);
    const mixed = JSON.stringify({ version: 1, ...scope, savedAt: 7, entries: [entry('a'), null, { original: 5 }, entry('b', { status: 'spoken' }), entry('c', { original: '' }), entry('d', { isSelf: 'yes', voiceGender: 'robot', directedBy: 3 })] });
    const parsed = h.parseTranscript(mixed);
    same(parsed.entries.map(item => item.id), ['kept-7-0', 'kept-7-5']);
    same([parsed.entries[1].isSelf, parsed.entries[1].voiceGender, parsed.entries[1].directedBy], [null, undefined, 'language']);
});

test('a damaged file falls back to the spare copy, and an unreadable store is an empty one', async () => {
    const h = harness();
    h.store.texts = ['{"version":1,"entr', h.serialiseTranscript({ ...scope, savedAt: 3, entries: [entry('a')] })];
    assert.equal((await h.keeper.restore(scope)).length, 1);
    same(await harness({ unreadable: true }).keeper.restore(scope), []);
});

test('only the newest lines are kept, so the file cannot grow without limit', () => {
    const h = harness();
    const many = Array.from({ length: h.MAX_KEPT + 5 }, (_, index) => entry(`p${index}`, { translated: `line ${index}` }));
    const parsed = h.parseTranscript(h.serialiseTranscript({ ...scope, savedAt: 1, entries: many }));
    assert.equal(parsed.entries.length, h.MAX_KEPT);
    assert.equal(parsed.entries[0].translated, 'line 5');
});

test('a failed write is reported once, without text, and never throws into the conversation', async () => {
    const h = harness({ full: true });
    h.keeper.update(scope, [entry('a')]);
    await h.fire();
    h.keeper.update(scope, [entry('a'), entry('b')]);
    await h.fire();
    same(h.lines, ['transcript could not be saved; it stays on screen only']);
});

test('the file store replaces the transcript through a spare, and reads the spare when the main copy is gone', async () => {
    const d = disk();
    const { transcriptFiles } = sourceLoader(d.mock)('src/services/transcriptStore.ts');
    const files = transcriptFiles();
    same(await files.read(), []);
    await files.write('one');
    await files.write('two');
    same([...d.files], [['last-conversation.json', 'two']]);
    // Killed between deleting the old copy and moving the new one into place.
    d.files.clear();
    d.files.set('last-conversation.json.part', 'three');
    same(await files.read(), ['three']);
    await files.write('four');
    same([...d.files], [['last-conversation.json', 'four']]);
    await files.remove();
    assert.equal(d.files.size, 0);
});
