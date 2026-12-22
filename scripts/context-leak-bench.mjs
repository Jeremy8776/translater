// Context-leak bench: how often Hy-MT2 renders its context instead of the line, per model file and
// backend, on the phone but without the app. It answers "is it the file or the backend" by running the
// same prompts through scripts/translator-device-bench.ps1 for each combination.
//
// Nothing here is a copy of app logic: prompts come from TranslationPrompt.java (through
// scripts/ContextPrompts.java) and the verdict from src/services/translationLeak.ts. The replay in
// score() follows ConversationSession.translate: a line is retried without context when its output
// repeats the final translation of one of the two lines before it, and the retry becomes its final
// translation. Decoding is greedy from an empty cache, so each prompt has one answer per backend and
// the two prompts per line can be run ahead of the verdict.
//
// What it does not copy: in the app a line can be translated before the line ahead of it is complete,
// and the recogniser can revise a line. Here every earlier line is complete.
//
// Usage (from the app folder):
//   node scripts/context-leak-bench.mjs prepare NAME (--script family-zh | --events FILE.events.tsv | --lines FILE.txt) [--loops 3] [--context 2]
//   ./scripts/translator-device-bench.ps1 -Conversation NAME -Prepared -Passes 1 -Backends cpu,hexagon -Model ...
//   node scripts/context-leak-bench.mjs score NAME ROWS.tsv [--quiet] [--context 2]
// --context sets how many earlier lines go in the prompt and in the leak check (the app uses 2); give
// the same number to prepare and score. Rows can also come from scripts/translation-checklist-desktop.py
// with --name NAME.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sourceLoader } from '../tests/load-source.mjs';

const FOLDER = '.local/bench/translator-device';
const CONTEXT_LINES = Number(process.argv.includes('--context') ? process.argv[process.argv.indexOf('--context') + 1] : 2);

function option(name, fallback) {
    const at = process.argv.indexOf('--' + name);
    return at < 0 ? fallback : process.argv[at + 1];
}

function rows(file) {
    const [header, ...body] = readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
    const names = header.split('\t');
    return body.map(line => Object.fromEntries(line.split('\t').map((cell, index) => [names[index], cell])));
}

function sourceLines() {
    const plain = option('lines');
    if (plain) return readFileSync(plain, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const events = option('events');
    // entry rows are id|from>to|original|translated|voice; only Chinese lines are benched.
    if (events) return rows(events).filter(row => row.type === 'entry').map(row => row.value.split('|'))
        .filter(parts => parts[1] === 'CHINESE>ENGLISH').map(parts => parts[2]);
    return rows(`config/test-conversations/${option('script', 'family-zh')}.tsv`).filter(row => row.voice.startsWith('zh-')).map(row => row.text);
}

function run(command, args) {
    const result = spawnSync(command, args, { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr || result.error}`);
}

function prepare(name) {
    mkdirSync(FOLDER, { recursive: true });
    const lines = sourceLines();
    const loops = option('loops', '1');
    writeFileSync(`${FOLDER}/${name}.lines.txt`, lines.join('\n') + '\n', 'utf8');
    const classes = mkdtempSync(join(tmpdir(), 'context-prompts-'));
    run('javac', ['-encoding', 'UTF-8', '-d', classes, 'native/translate/TranslationPrompt.java', 'scripts/ContextPrompts.java']);
    run('java', ['-cp', classes, 'com.translater.translate.ContextPrompts', `${FOLDER}/${name}.lines.txt`, `${FOLDER}/${name}.prompts.txt`, loops, String(CONTEXT_LINES)]);
    console.log(`${lines.length} lines x ${loops} loops, two prompts each, in ${FOLDER}/${name}.prompts.txt`);
}

function score(name, file) {
    const { repeatsEarlier } = sourceLoader()('src/services/translationLeak.ts');
    const lines = readFileSync(`${FOLDER}/${name}.lines.txt`, 'utf8').split('\n').filter(Boolean);
    const outputs = new Map();
    for (const line of readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
        const cells = line.split('\t');
        if (cells[0] === '1' && cells.length >= 8) outputs.set(Number(cells[1]), cells.slice(7).join('\t').trim());
    }
    const count = Math.floor(outputs.size / 2);
    const final = [];
    const sources = Array.from({ length: count }, (_, index) => lines[index % lines.length]);
    let retried = 0;
    for (let index = 0; index < count; index++) {
        const withContext = outputs.get(index * 2 + 1);
        const alone = outputs.get(index * 2 + 2);
        const source = sources[index];
        const repeats = index > 0 && repeatsEarlier(withContext, final.slice(Math.max(0, index - CONTEXT_LINES), index), source,
            sources.slice(Math.max(0, index - CONTEXT_LINES), index));
        if (repeats) retried++;
        final.push(repeats ? alone : withContext);
        if (process.argv.includes('--quiet')) continue;
        console.log(`${index + 1}\t${repeats ? 'RETRY' : 'ok'}\t${[...source].length} chars\t${source}\t${withContext}${repeats ? `\t=> ${alone}` : ''}`);
    }
    console.log(`${file}: ${retried} of ${count} lines repeated their context`);
}

const [command, name, file] = process.argv.slice(2);
if (command === 'prepare' && name) prepare(name);
else if (command === 'score' && name && file) score(name, file);
else { console.error('usage: context-leak-bench.mjs prepare NAME [--script S | --events F | --lines F] [--loops N] [--context N] | score NAME ROWS.tsv [--quiet] [--context N]'); process.exit(2); }
