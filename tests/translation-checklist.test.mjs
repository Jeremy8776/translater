import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inTargetLanguage, parseChecklist, scoreLine, tally } from '../scripts/translation-checklist-core.mjs';

const never = () => false;
const sample = parseChecklist([
    'script\tline\tkind\tmust\tnot\tnote',
    'family-zh\t6\tdialect\tokay|alright\tmmhm\t中中中 is okay',
    'family-zh\t16\tnumber\t\\b18|eighteenth\t\t十八号',
].join('\n'));

test('the shipped checklist parses, and every check names a known kind', () => {
    const checks = parseChecklist(readFileSync('config/translation-checklist.tsv', 'utf8'));
    assert.ok(checks.size > 50);
});

test('a check passes on its pattern and fails on its forbidden one', () => {
    const okay = scoreLine('Okay, okay, then tea.', 'EN', sample.get('family-zh|6'), [], never);
    assert.deepEqual(okay.map(item => item.pass), [true, true, true]);
    const literal = scoreLine('Mmhm, okay, then tea.', 'EN', sample.get('family-zh|6'), [], never);
    assert.equal(literal[0].pass, false, 'the dialect word read as Mandarin is an error even beside a right word');
});

test('numbers are matched as numbers, not inside other numbers', () => {
    assert.equal(scoreLine('On the 18th, after three.', 'EN', sample.get('family-zh|16'), [], never)[0].pass, true);
    assert.equal(scoreLine('On the 28th, after three.', 'EN', sample.get('family-zh|16'), [], never)[0].pass, false);
});

test('output in the wrong language is an error', () => {
    assert.equal(inTargetLanguage('好了大家，趁热吃吧。', 'ZH'), true);
    assert.equal(inTargetLanguage('Daniel 喝啥？', 'ZH'), true, 'a name may stay in Latin script');
    assert.equal(inTargetLanguage('Okay everyone, let us eat.', 'ZH'), false);
    assert.equal(inTargetLanguage('Then tea.', 'EN'), true);
    assert.equal(inTargetLanguage('那就喝茶。', 'EN'), false);
    assert.equal(inTargetLanguage('  ', 'EN'), false);
});

test('a leak is an error, judged by the verdict passed in against the two lines before', () => {
    let seen;
    const results = scoreLine('Then tea.', 'EN', [], ['a', 'b', 'c'], (text, earlier) => { seen = earlier; return true; });
    assert.deepEqual(seen, ['b', 'c']);
    assert.equal(results.find(item => item.kind === 'leak').pass, false);
});

test('errors are tallied per direction and kind', () => {
    const totals = tally(new Map(), 'ZH>EN', [{ kind: 'number', pass: false }, { kind: 'number', pass: true }]);
    assert.deepEqual(totals.get('ZH>EN|number'), { checks: 2, errors: 1 });
});

test('a curly apostrophe matches a pattern typed with a straight one', () => {
    const checks = parseChecklist("script\tline\tkind\tmust\tnot\tnote\nfamily-zh\t1\tnegation\tdon't\t\tdo not");
    assert.equal(scoreLine('Don’t eat it all.', 'EN', checks.get('family-zh|1'), [], never)[0].pass, true);
});

test('every check points at a line that exists', () => {
    const lengths = new Map();
    for (const key of parseChecklist(readFileSync('config/translation-checklist.tsv', 'utf8')).keys()) {
        const [script, line] = key.split('|');
        if (!lengths.has(script)) {
            const text = readFileSync(`config/test-conversations/${script}.tsv`, 'utf8');
            lengths.set(script, text.split(/\r?\n/).filter(Boolean).length - 1);
        }
        assert.ok(Number(line) >= 1 && Number(line) <= lengths.get(script), key);
    }
});
