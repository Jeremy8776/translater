import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * House rules for the screens, checked in the source so a sweep does not drift back.
 * Touch targets come from `layout.touch` (48), never a smaller number or `touch - something`.
 * `minHeight: 0` is a flex layout value, not a control size, so it is allowed.
 * A selected radio or switch reports `checked`, which is what TalkBack reads for those roles.
 */
const ROOTS = ['src/components', 'src/screens'];
const sources = ROOTS.flatMap(root => readdirSync(root).filter(name => /\.tsx?$/.test(name))
    .map(name => ({ name, text: readFileSync(join(root, name), 'utf8') })));

test('no control is sized below the 48 point touch target', () => {
    const offenders = sources.flatMap(({ name, text }) => [
        ...[...text.matchAll(/layout\.touch\s*-\s*/g)].map(() => `${name}: layout.touch minus a gap`),
        ...[...text.matchAll(/minHeight:\s*(\d+)/g)].filter(match => Number(match[1]) > 0 && Number(match[1]) < 48).map(match => `${name}: minHeight ${match[1]}`),
    ]);
    assert.deepEqual(offenders, []);
});

test('radios report checked, not selected', () => {
    const offenders = sources.filter(({ text }) => /accessibilityRole="radio"[^>]*accessibilityState=\{\{ selected/.test(text)).map(({ name }) => name);
    assert.deepEqual(offenders, []);
});

test('errors use the shared ErrorNote rather than a copy of its styles', () => {
    const offenders = sources.filter(({ name, text }) => name !== 'Controls.tsx' && /borderColor: t\.colors\.error/.test(text)).map(({ name }) => name);
    assert.deepEqual(offenders, []);
});
