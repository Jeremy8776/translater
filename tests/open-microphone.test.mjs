import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const load = sourceLoader();
const { ReplyTurns } = load('src/services/replyTurns.ts');
const { EngineRegistry } = load('src/services/translationEngine.ts');

const settle = async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve(); };

/** Listen says a line in the headphones from 10 s until ended, while their microphone is open. */
async function wearing(line) {
    let clock = 10_000;
    const said = [];
    const reports = [];
    const engines = new EngineRegistry();
    engines.register({ id: 'fake', offline: true, isReady: () => true, translate: async ({ text }) => ({ text: `[ZH] ${text}`, engineId: 'fake' }) });
    const replies = new ReplyTurns({ self: 'ENGLISH', other: 'CHINESE' },
        { engines, speak: async job => { said.push(job.text); }, now: () => clock, report: message => reports.push(message) },
        { onEntry: () => {}, onError: message => { throw new Error(message); } });
    let end;
    const played = replies.inEar(line, () => new Promise(resolve => { end = resolve; }));
    return {
        said, reports,
        end: async at => { clock = at; end('route'); return played; },
        hear: async (text, from, to) => { clock = to; const heard = replies.hear({ text, spokenFrom: from, spokenTo: to }); await settle(); return heard; },
    };
}

test('a line in the headphones that their microphone picks up is not said back as a reply', async () => {
    const t = await wearing('We have to buy water before the shop closes.');
    assert.equal(await t.hear('have to buy water before the shop closes', 10_500, 12_500), false);
    assert.equal(await t.end(13_000), 'route');
    assert.deepEqual(t.said, []);
    assert.equal(t.reports.length, 1);
    assert.doesNotMatch(t.reports[0], /water/, 'reports carry counts, never words');
});

test('an answer over that line is a reply, even when short and in its words; so is the same sentence later', async () => {
    const t = await wearing('We have to buy water before the shop closes.');
    assert.equal(await t.hear('Buy water?', 10_500, 11_500), true);
    assert.equal(await t.hear('I will go to the shop with you after dinner', 11_500, 12_500), true);
    await t.end(13_000);
    assert.equal(await t.hear('We have to buy water before the shop closes', 15_000, 17_000), true);
    assert.equal(t.said.length, 3);
});
