import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * A file that has grown past these limits is doing too much, and no amount of care makes
 * a large file easy to reason about or safe to edit. ESLint enforces a code-line budget on
 * TypeScript, but it cannot see the native sources, and it discounts comments and blank
 * lines. This checks raw length across everything so nothing escapes by being verbose.
 */
const HARD_LIMIT = 700;
const SOFT_LIMIT = 500;
const ROOTS = ['src', 'native', 'tests', 'scripts', 'plugins'];
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.java', '.kt', '.ps1'];

/** Walk a directory tree, ignoring build output and dependencies. */
function collect(directory, found = []) {
    for (const entry of readdirSync(directory)) {
        if (entry === 'node_modules' || entry.startsWith('.')) continue;
        const path = join(directory, entry);
        if (statSync(path).isDirectory()) { collect(path, found); continue; }
        if (EXTENSIONS.some(extension => entry.endsWith(extension))) found.push(path);
    }
    return found;
}

const files = ROOTS.flatMap(root => collect(root)).map(path => ({
    path: relative('.', path).split(sep).join('/'),
    lines: readFileSync(path, 'utf8').split('\n').length,
}));

test('the project has source files to measure', () => {
    assert.ok(files.length > 20, `expected a populated tree, found ${files.length} files`);
});

test(`no source file exceeds the ${HARD_LIMIT} line hard limit`, () => {
    const over = files.filter(file => file.lines > HARD_LIMIT);
    assert.deepEqual(over, [], `split these by responsibility:\n${over.map(f => `  ${f.path}: ${f.lines}`).join('\n')}`);
});

test(`no source file exceeds the ${SOFT_LIMIT} line guideline`, () => {
    // Kept as a failure rather than a warning: a test that only prints gets ignored, and
    // the point of the guideline is to force the split before the hard limit is in sight.
    const over = files.filter(file => file.lines > SOFT_LIMIT);
    assert.deepEqual(over, [], `approaching the hard limit, split by responsibility:\n${over.map(f => `  ${f.path}: ${f.lines}`).join('\n')}`);
});
