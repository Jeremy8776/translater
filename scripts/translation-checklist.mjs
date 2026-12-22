// Stage 3 translation checklist on the phone: counts translation errors per kind and direction for a
// model file and backend, from the rows scripts/translator-device-bench.ps1 saves.
//
// Lines are every line of family-zh, family-en, family-casual and family-clean, in both directions.
// Prompts are the app's own (TranslationPrompt.java through scripts/ChecklistPrompts.java), with two
// earlier lines in the same language as context. Checks live in config/translation-checklist.tsv; the
// scoring is scripts/translation-checklist-core.mjs; the leak verdict is src/services/translationLeak.ts.
//
// Usage (from the app folder):
//   node scripts/translation-checklist.mjs prepare checklist
//   node scripts/translation-checklist.mjs prepare everyday replies-en vague-zh   (ordering, replies, vague numbers)
//   ./scripts/translator-device-bench.ps1 -Conversation checklist -Prepared -Passes 1 -Backends cpu
//   ./scripts/translator-device-bench.ps1 -Conversation checklist -Prepared -Passes 1 -Backends hexagon -Model ...
//   node scripts/translation-checklist.mjs score checklist ROWS.tsv [ROWS.tsv ...] [--failures]
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { sourceLoader } from '../tests/load-source.mjs';
import { KINDS, parseChecklist, scoreLine, tally } from './translation-checklist-core.mjs';

const FOLDER = '.local/bench/translator-device';
const SCRIPTS = ['family-zh', 'family-en', 'family-casual', 'family-clean'];

function rows(file) {
    const [header, ...body] = readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
    const names = header.split('\t');
    return body.map(line => Object.fromEntries(line.split('\t').map((cell, index) => [names[index], cell])));
}

function run(command, args) {
    const result = spawnSync(command, args, { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr || result.error}`);
}

function prepare(name, scripts) {
    mkdirSync(FOLDER, { recursive: true });
    const lines = ['script\tline\tfrom\tto\ttext'];
    for (const script of scripts) {
        rows(`config/test-conversations/${script}.tsv`).forEach((row, index) => {
            const from = row.voice.startsWith('zh-') ? 'ZH' : 'EN';
            lines.push([script, index + 1, from, from === 'ZH' ? 'EN' : 'ZH', row.text].join('\t'));
        });
    }
    writeFileSync(`${FOLDER}/${name}.lines.tsv`, lines.join('\n') + '\n', 'utf8');
    const classes = mkdtempSync(join(tmpdir(), 'checklist-prompts-'));
    run('javac', ['-encoding', 'UTF-8', '-d', classes, 'native/translate/TranslationPrompt.java', 'scripts/ChecklistPrompts.java']);
    run('java', ['-cp', classes, 'com.translater.translate.ChecklistPrompts', `${FOLDER}/${name}.lines.tsv`, `${FOLDER}/${name}.prompts.txt`]);
    console.log(`${lines.length - 1} lines, one prompt each, in ${FOLDER}/${name}.prompts.txt`);
}

/** Bench rows: a load line, a header, rows, a summary. Only pass 1 is read. */
function benchRows(file) {
    const text = readFileSync(file, 'utf8').replace(/^﻿/, '');
    const body = text.split(/\r?\n/).filter(line => /^1\t\d+\t/.test(line));
    return body.map(line => {
        const cells = line.split('\t');
        return { line: Number(cells[1]), ms: Number(cells[6]), translation: cells.slice(7).join('\t').trim() };
    });
}

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length ? sorted[Math.floor(sorted.length / 2)] : NaN;
}

function score(name, files, showFailures) {
    const lines = rows(`${FOLDER}/${name}.lines.tsv`);
    const checks = parseChecklist(readFileSync('config/translation-checklist.tsv', 'utf8'));
    const { repeatsEarlier } = sourceLoader()('src/services/translationLeak.ts');
    const columns = [];
    for (const file of files) {
        const bench = benchRows(file);
        if (bench.length !== lines.length) throw new Error(`${file}: ${bench.length} rows for ${lines.length} lines`);
        const totals = new Map();
        const earlier = new Map();
        const said = new Map();
        const times = { ZH: [], EN: [] };
        const failures = [];
        bench.forEach((row, index) => {
            const line = lines[index];
            const direction = `${line.from}>${line.to}`;
            const key = `${line.script}|${line.from}`;
            const before = earlier.get(key) ?? [];
            const saidBefore = said.get(key) ?? [];
            const results = scoreLine(row.translation, line.to, checks.get(`${line.script}|${line.line}`), before, repeatsEarlier, line.text, saidBefore);
            tally(totals, direction, results);
            before.push(row.translation);
            earlier.set(key, before);
            said.set(key, [...saidBefore, line.text]);
            times[line.from].push(row.ms);
            for (const result of results.filter(item => !item.pass)) {
                failures.push(`${line.script} ${line.line} ${result.kind} (${result.note}): ${row.translation}`);
            }
        });
        columns.push({ file: basename(file), totals, times, failures });
    }
    for (const column of columns) {
        console.log(`\n${column.file}: median ms ZH>EN ${median(column.times.ZH)}, EN>ZH ${median(column.times.EN)}`);
        if (showFailures) column.failures.forEach(line => console.log('  ' + line));
    }
    console.log('\ndirection\tkind\tchecks\t' + columns.map((_, index) => `errors ${index + 1}`).join('\t'));
    for (const direction of ['ZH>EN', 'EN>ZH']) {
        for (const kind of [...KINDS, 'all']) {
            const cells = columns.map(column => {
                const entries = kind === 'all'
                    ? [...column.totals].filter(([key]) => key.startsWith(direction)).map(([, value]) => value)
                    : [column.totals.get(`${direction}|${kind}`)].filter(Boolean);
                return entries.reduce((sum, entry) => ({ checks: sum.checks + entry.checks, errors: sum.errors + entry.errors }), { checks: 0, errors: 0 });
            });
            if (cells[0].checks) console.log(`${direction}\t${kind}\t${cells[0].checks}\t${cells.map(cell => cell.errors).join('\t')}`);
        }
    }
}

const [command, name, ...rest] = process.argv.slice(2);
if (command === 'prepare' && name) prepare(name, rest.length ? rest : SCRIPTS);
else if (command === 'score' && name && rest.some(item => !item.startsWith('--'))) score(name, rest.filter(item => !item.startsWith('--')), rest.includes('--failures'));
else console.log('usage: node scripts/translation-checklist.mjs prepare NAME [SCRIPT ...] | score NAME ROWS.tsv [ROWS.tsv ...] [--failures]');
