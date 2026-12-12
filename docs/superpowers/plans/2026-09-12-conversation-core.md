# Conversation Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and fully test the pure-logic pipeline that turns revising recognition hypotheses into routed, spoken translations, so the native audio work in later plans plugs into proven code.

**Architecture:** Four independent modules with no native dependencies. `PhraseCommitter` decides when revising text is stable enough to speak. `EchoRejector` discards our own synthesis coming back through the microphone. `TranslationEngine` is an interface with a DeepL implementation, so an on-device engine can be added without touching callers. `OutputQueue` serialises synthesis, routes each phrase to earbuds or speaker, and surfaces backlog rather than dropping speech.

**Tech Stack:** TypeScript, no runtime dependencies. Tests run under `node --test` through the existing `tests/load-source.mjs` transpiling loader, which mocks native boundaries.

**Scope:** This plan is plan 1 of 4 for rung 1 of [the ambient conversation translation design](../specs/2026-09-12-ambient-conversation-translation-design.md). It adds no UI and touches no native code.

---

## File Structure

| File | Responsibility |
| --- | --- |
| Create `src/services/phraseCommitter.ts` | Stable-prefix commitment policy over revising hypotheses |
| Create `src/services/echoRejector.ts` | Text-level rejection of our own recently spoken output |
| Create `src/services/translationEngine.ts` | Engine interface and readiness-aware registry |
| Create `src/services/engines/deeplEngine.ts` | DeepL implementation of the engine interface |
| Create `src/services/outputRouter.ts` | Destination routing and bounded serial synthesis queue |
| Modify `src/services/translationQueue.ts` | Add a `pending` getter so backlog can be observed |
| Create `tests/conversation-core.test.mjs` | Tests for all of the above |

Every file stays well under the project's 500-line limit. `engines/` is a new directory so
further implementations sit beside the DeepL one rather than accumulating in `services/`.

---

## Task 1: Phrase commitment

Recognition emits hypotheses that revise as more audio arrives. Speaking a hypothesis is
irreversible, so we only speak the part of the text that has stopped changing. This is the
simplified stable-prefix policy from the spec.

**Files:**
- Create: `src/services/phraseCommitter.ts`
- Test: `tests/conversation-core.test.mjs`

- [ ] **Step 1: Write the failing tests**

Create `tests/conversation-core.test.mjs`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './load-source.mjs';

const load = () => sourceLoader();
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const response = (text, detected = 'EN') => ({ ok: true, json: async () => ({ translations: [{ text, detected_source_language: detected }] }) });

test('a word is only committed once it has survived the stability window', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const spoken = [];
    const committer = new PhraseCommitter({ stabilityMs: 300, minWords: 2 }, phrase => spoken.push(phrase.text));

    committer.observe({ text: 'the meeting is', isFinal: false, at: 0 });
    assert.deepEqual(spoken, [], 'nothing has been seen for long enough yet');

    committer.observe({ text: 'the meeting is at', isFinal: false, at: 250 });
    assert.deepEqual(spoken, [], 'still inside the window for the earliest words');

    committer.observe({ text: 'the meeting is at four', isFinal: false, at: 400 });
    assert.deepEqual(spoken, ['the meeting is'], 'only words older than the window are spoken');
});

test('a revised tail is never spoken twice', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const spoken = [];
    const committer = new PhraseCommitter({ stabilityMs: 100, minWords: 1 }, phrase => spoken.push(phrase.text));

    committer.observe({ text: 'send it to Ann', isFinal: false, at: 0 });
    committer.observe({ text: 'send it to Ann', isFinal: false, at: 200 });
    assert.deepEqual(spoken, ['send it to Ann']);

    committer.observe({ text: 'send it to Ann tomorrow', isFinal: true, at: 400 });
    assert.deepEqual(spoken, ['send it to Ann', 'tomorrow'], 'only the new words are spoken');
});

test('a final result that contradicts what was already spoken emits only the divergent tail', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const spoken = [];
    const committer = new PhraseCommitter({ stabilityMs: 100, minWords: 1 }, phrase => spoken.push(phrase.text));

    committer.observe({ text: 'I need a taxi', isFinal: false, at: 0 });
    committer.observe({ text: 'I need a taxi', isFinal: false, at: 200 });
    assert.deepEqual(spoken, ['I need a taxi']);

    committer.observe({ text: 'I need a table', isFinal: true, at: 300 });
    assert.deepEqual(spoken, ['I need a taxi', 'table'], 'the shared prefix is not repeated');
});

test('short fragments are held back until they carry enough words', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const spoken = [];
    const committer = new PhraseCommitter({ stabilityMs: 100, minWords: 3 }, phrase => spoken.push(phrase.text));

    committer.observe({ text: 'so', isFinal: false, at: 0 });
    committer.observe({ text: 'so anyway', isFinal: false, at: 200 });
    committer.observe({ text: 'so anyway we', isFinal: false, at: 400 });
    assert.deepEqual(spoken, [], 'two stable words is below the threshold');

    committer.observe({ text: 'so anyway we left', isFinal: false, at: 600 });
    assert.deepEqual(spoken, ['so anyway we']);
});

test('reset clears committed history so a new turn starts clean', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const spoken = [];
    const committer = new PhraseCommitter({ stabilityMs: 100, minWords: 1 }, phrase => spoken.push(phrase.text));

    committer.observe({ text: 'hello', isFinal: true, at: 0 });
    committer.reset();
    committer.observe({ text: 'hello', isFinal: true, at: 100 });
    assert.deepEqual(spoken, ['hello', 'hello'], 'the same words are legitimate in a new turn');
});

test('each committed phrase carries a distinct identity', () => {
    const { PhraseCommitter } = load()('src/services/phraseCommitter.ts');
    const ids = [];
    const committer = new PhraseCommitter({ stabilityMs: 100, minWords: 1 }, phrase => ids.push(phrase.id));
    committer.observe({ text: 'one', isFinal: true, at: 0 });
    committer.observe({ text: 'two', isFinal: true, at: 100 });
    assert.equal(ids.length, 2);
    assert.notEqual(ids[0], ids[1]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm.cmd test`
Expected: FAIL with `Unmocked boundary` or `Cannot find module` for `src/services/phraseCommitter.ts`.

- [ ] **Step 3: Write the implementation**

Create `src/services/phraseCommitter.ts`:

```typescript
export interface Hypothesis { text: string; isFinal: boolean; at: number; }
export interface CommittedPhrase { id: string; text: string; at: number; }
export interface CommitPolicy {
    /** How long a shared prefix must persist before it is safe to speak. */
    stabilityMs: number;
    /** Fragments shorter than this are held back so playback is not choppy. */
    minWords: number;
}

/** Split on any whitespace run; empty input yields no words rather than one blank word. */
function words(text: string): string[] {
    return text.trim().length ? text.trim().split(/\s+/) : [];
}

/** Compare on whole words so a partial word is never spoken as if it were complete. */
export function commonWordPrefix(left: string, right: string): string {
    const a = words(left);
    const b = words(right);
    const shared: string[] = [];
    for (let index = 0; index < Math.min(a.length, b.length); index++) {
        if (a[index] !== b[index]) break;
        shared.push(a[index]);
    }
    return shared.join(' ');
}

/**
 * Speaking a translation cannot be taken back, so only text that has stopped changing is
 * released. Each word position remembers when recognition last changed it; a word becomes
 * speakable once that sighting is older than the stability window. Tracking per word
 * rather than per prefix matters, because otherwise every new word at the end of an
 * utterance would reset the stability of the settled words in front of it and nothing
 * would ever commit mid-stream.
 */
export class PhraseCommitter {
    private seen: string[] = [];
    private firstSeen: number[] = [];
    private spokenText = '';
    private spokenCount = 0;
    private sequence = 0;

    constructor(private policy: CommitPolicy, private emit: (phrase: CommittedPhrase) => void) {}

    /** Feed one recognition hypothesis. Emits at most one phrase per call. */
    observe(hypothesis: Hypothesis): void {
        if (hypothesis.isFinal) {
            this.release(hypothesis.text, hypothesis.at, true);
            this.reset();
            return;
        }
        this.track(words(hypothesis.text), hypothesis.at);
        let ready = 0;
        while (ready < this.seen.length && hypothesis.at - this.firstSeen[ready] >= this.policy.stabilityMs) ready++;
        if (ready <= this.spokenCount) return;
        const pending = this.seen.slice(this.spokenCount, ready);
        if (pending.length < this.policy.minWords) return;
        this.spokenCount = ready;
        this.spokenText = this.seen.slice(0, ready).join(' ');
        this.publish(pending.join(' '), hypothesis.at);
    }

    /** Begin a new turn; identical words are legitimate again after this. */
    reset(): void {
        this.seen = [];
        this.firstSeen = [];
        this.spokenText = '';
        this.spokenCount = 0;
    }

    /** A word keeps its original sighting time until recognition actually changes it. */
    private track(incoming: string[], at: number): void {
        for (let index = 0; index < incoming.length; index++) {
            if (index >= this.seen.length || this.seen[index] !== incoming[index]) {
                this.seen[index] = incoming[index];
                this.firstSeen[index] = at;
            }
        }
        this.seen.length = incoming.length;
        this.firstSeen.length = incoming.length;
    }

    /** Emit only the words beyond what was already spoken. A final result always flushes. */
    private release(text: string, at: number, force: boolean): void {
        const overlap = commonWordPrefix(this.spokenText, text);
        const pending = words(text).slice(words(overlap).length);
        if (!pending.length) return;
        if (!force && pending.length < this.policy.minWords) return;
        this.spokenText = text;
        this.publish(pending.join(' '), at);
    }

    /** Identity survives reset, so phrases from different turns never share an id. */
    private publish(text: string, at: number): void {
        this.emit({ id: `phrase-${++this.sequence}-${at}`, text, at });
    }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm.cmd test`
Expected: PASS, with the six new tests reported alongside the existing 24.

- [ ] **Step 5: Verify typecheck and lint are clean**

Run: `npm.cmd run typecheck` then `npm.cmd run lint`
Expected: both produce no output and exit 0.

- [ ] **Step 6: Commit locally**

```bash
git add src/services/phraseCommitter.ts tests/conversation-core.test.mjs
git commit -m "feat: commit recognition hypotheses only once the prefix is stable"
```

---

## Task 2: Echo rejection

Layer three of the spec's feedback defence. Our translated speech leaves the phone speaker
inches from the microphone. Even with hardware echo cancellation and a capture gate, some
of it returns as a transcript. This module recognises our own words coming back.

**Files:**
- Create: `src/services/echoRejector.ts`
- Test: `tests/conversation-core.test.mjs`

- [ ] **Step 1: Write the failing tests**

Append to `tests/conversation-core.test.mjs`:

```javascript
test('text we just spoke is rejected when it returns as a transcript', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('the meeting is at four', 1000);
    assert.equal(rejector.shouldReject('the meeting is at four', 1200), true);
});

test('punctuation and casing differences do not defeat rejection', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('The meeting is at four.', 1000);
    assert.equal(rejector.shouldReject('the meeting is at four', 1200), true);
});

test('a partially recognised echo is still rejected', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('please could you pass the salt', 1000);
    assert.equal(rejector.shouldReject('could you pass the salt', 1300), true);
});

test('genuinely different speech is not rejected', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('the meeting is at four', 1000);
    assert.equal(rejector.shouldReject('what time is dinner', 1200), false);
});

test('the same words spoken long after we said them are allowed through', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('the meeting is at four', 1000);
    assert.equal(rejector.shouldReject('the meeting is at four', 20000), false);
});

test('a single short word is only rejected on an exact match', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(8000);
    rejector.remember('yes', 1000);
    assert.equal(rejector.shouldReject('yes', 1100), true);
    assert.equal(rejector.shouldReject('no', 1100), false);
});

test('expired entries are discarded rather than accumulating', () => {
    const { EchoRejector } = load()('src/services/echoRejector.ts');
    const rejector = new EchoRejector(1000);
    rejector.remember('one', 0);
    rejector.remember('two', 500);
    rejector.shouldReject('anything', 2000);
    assert.equal(rejector.size, 0);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm.cmd test`
Expected: FAIL, `src/services/echoRejector.ts` cannot be loaded.

- [ ] **Step 3: Write the implementation**

Create `src/services/echoRejector.ts`:

```typescript
/** Strip case and punctuation so recognition formatting cannot defeat the comparison. */
function normalise(text: string): string[] {
    return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
}

/** Overlap against the shorter side, so a partially recognised echo still scores highly. */
function overlapRatio(left: string[], right: string[]): number {
    const shorter = left.length <= right.length ? left : right;
    const longer = shorter === left ? right : left;
    if (!shorter.length) return 0;
    const pool = [...longer];
    let matched = 0;
    for (const token of shorter) {
        const index = pool.indexOf(token);
        if (index !== -1) { pool.splice(index, 1); matched++; }
    }
    return matched / shorter.length;
}

/**
 * The final layer of feedback defence. Hardware echo cancellation is device-dependent and
 * the capture gate cannot cover room decay perfectly, so any transcript closely matching
 * something we spoke within the window is treated as our own voice returning.
 */
export class EchoRejector {
    private recent: { tokens: string[]; at: number }[] = [];

    /** A short window: beyond it, repetition is far more likely to be genuine speech. */
    constructor(private windowMs = 8000, private threshold = 0.7) {}

    /** Number of retained entries. Present so tests can prove pruning happens. */
    get size(): number { return this.recent.length; }

    /** Record text at the moment we begin speaking it. */
    remember(text: string, at: number): void {
        const tokens = normalise(text);
        if (tokens.length) this.recent.push({ tokens, at });
    }

    /** True when this transcript is most likely our own output coming back. */
    shouldReject(text: string, at: number): boolean {
        this.recent = this.recent.filter(entry => at - entry.at <= this.windowMs);
        const tokens = normalise(text);
        if (!tokens.length) return false;
        return this.recent.some(entry => {
            const shortest = Math.min(entry.tokens.length, tokens.length);
            // One-word utterances are too easy to match by chance, so demand equality.
            if (shortest < 2) return entry.tokens.join(' ') === tokens.join(' ');
            return overlapRatio(entry.tokens, tokens) >= this.threshold;
        });
    }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm.cmd test`
Expected: PASS, thirteen new tests total across tasks 1 and 2.

- [ ] **Step 5: Commit locally**

```bash
git add src/services/echoRejector.ts tests/conversation-core.test.mjs
git commit -m "feat: reject our own synthesis returning through the microphone"
```

---

## Task 3: Translation engine interface

The spec requires both an on-device and a network engine. Defining the contract now means
the on-device engine is added in a later plan without editing any caller.

**Files:**
- Create: `src/services/translationEngine.ts`
- Create: `src/services/engines/deeplEngine.ts`
- Test: `tests/conversation-core.test.mjs`

- [ ] **Step 1: Write the failing tests**

Append to `tests/conversation-core.test.mjs`:

```javascript
const fakeEngine = (id, offline, ready, translate) => ({
    id, offline, isReady: () => ready,
    translate: translate || (async request => ({ text: `${request.text}|${id}`, from: request.from, to: request.to, engine: id })),
});

test('an offline engine is preferred when offline operation is requested', () => {
    const { EngineRegistry } = load()('src/services/translationEngine.ts');
    const registry = new EngineRegistry();
    registry.register(fakeEngine('net', false, true));
    registry.register(fakeEngine('local', true, true));
    assert.equal(registry.select(true).id, 'local');
    assert.equal(registry.select(false).id, 'net');
});

test('an engine that is not ready is never selected', () => {
    const { EngineRegistry } = load()('src/services/translationEngine.ts');
    const registry = new EngineRegistry();
    registry.register(fakeEngine('local', true, false));
    registry.register(fakeEngine('net', false, true));
    assert.equal(registry.select(true).id, 'net', 'falls back rather than selecting an unready engine');
});

test('selecting with nothing ready fails with an actionable message', () => {
    const { EngineRegistry } = load()('src/services/translationEngine.ts');
    const registry = new EngineRegistry();
    registry.register(fakeEngine('local', true, false));
    assert.throws(() => registry.select(true), /no translation engine/i);
});

test('registering the same identifier twice replaces rather than duplicates', () => {
    const { EngineRegistry } = load()('src/services/translationEngine.ts');
    const registry = new EngineRegistry();
    registry.register(fakeEngine('local', true, true));
    registry.register(fakeEngine('local', true, true));
    assert.equal(registry.list().length, 1);
});

test('the DeepL engine translates through the shared provider client', async () => {
    const calls = [];
    const load2 = sourceLoader({
        'expo-secure-store': {},
        'react-native': { Platform: { OS: 'android' } },
    }, {
        fetch: async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return response('你好'); },
    });
    const { createDeepLEngine } = load2('src/services/engines/deeplEngine.ts');
    const engine = createDeepLEngine(() => 'key-1234');
    assert.equal(engine.offline, false);
    assert.equal(engine.isReady(), true);
    const outcome = await engine.translate({ text: 'hello', from: 'ENGLISH', to: 'CHINESE' });
    assert.equal(outcome.text, '你好');
    assert.equal(outcome.engine, 'deepl');
    assert.equal(calls[0].body.target_lang, 'ZH');
});

test('the DeepL engine reports itself unready without a key', () => {
    const load2 = sourceLoader({ 'expo-secure-store': {}, 'react-native': { Platform: { OS: 'android' } } }, { fetch: async () => response('x') });
    const { createDeepLEngine } = load2('src/services/engines/deeplEngine.ts');
    assert.equal(createDeepLEngine(() => null).isReady(), false);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm.cmd test`
Expected: FAIL, `src/services/translationEngine.ts` cannot be loaded.

- [ ] **Step 3: Write the interface and registry**

Create `src/services/translationEngine.ts`:

```typescript
export interface TranslationRequest {
    text: string;
    /** Language catalogue identifiers, not provider codes. */
    from: string;
    to: string;
    signal?: AbortSignal;
}
export interface TranslationOutcome {
    text: string;
    from: string;
    to: string;
    /** Which engine produced this, so the interface can attribute quality honestly. */
    engine: string;
}
export interface TranslationEngine {
    readonly id: string;
    /** True when the engine needs no network, which airplane-mode sessions require. */
    readonly offline: boolean;
    isReady(): boolean;
    translate(request: TranslationRequest): Promise<TranslationOutcome>;
}

/**
 * Holds the available engines and picks one. Readiness is asked at selection time rather
 * than registration time, because a key can be removed and a model can be deleted while
 * the app is running.
 */
export class EngineRegistry {
    private engines = new Map<string, TranslationEngine>();

    /** Re-registering an identifier replaces it, so reloads cannot accumulate duplicates. */
    register(engine: TranslationEngine): void { this.engines.set(engine.id, engine); }

    list(): TranslationEngine[] { return [...this.engines.values()]; }

    get(id: string): TranslationEngine | undefined { return this.engines.get(id); }

    /** Prefer the requested mode, but never return an engine that cannot run. */
    select(preferOffline: boolean): TranslationEngine {
        const ready = this.list().filter(engine => engine.isReady());
        const preferred = ready.find(engine => engine.offline === preferOffline);
        const chosen = preferred ?? ready[0];
        if (!chosen) throw new Error('No translation engine is ready. Check Settings.');
        return chosen;
    }
}
```

- [ ] **Step 4: Write the DeepL implementation**

Create `src/services/engines/deeplEngine.ts`:

```typescript
import { requestTranslation } from '../deeplClient';
import { languageCode } from '../../config/languages';
import type { TranslationEngine, TranslationRequest, TranslationOutcome } from '../translationEngine';

/**
 * Wraps the existing provider client behind the engine interface. The key is supplied by a
 * callback rather than captured, so removing it in Settings takes effect immediately
 * without re-registering the engine.
 */
export function createDeepLEngine(readKey: () => string | null): TranslationEngine {
    return {
        id: 'deepl',
        offline: false,
        isReady: () => Boolean(readKey()),
        async translate(request: TranslationRequest): Promise<TranslationOutcome> {
            const key = readKey();
            if (!key) throw new Error('Add your DeepL API key in Settings to translate.');
            const result = await requestTranslation(
                key, request.text.trim(), languageCode(request.to), languageCode(request.from), request.signal,
            );
            return { text: result.text, from: result.detected, to: languageCode(request.to), engine: 'deepl' };
        },
    };
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm.cmd test`
Expected: PASS, nineteen new tests total.

- [ ] **Step 6: Verify typecheck and lint are clean**

Run: `npm.cmd run typecheck` then `npm.cmd run lint`
Expected: both produce no output and exit 0.

- [ ] **Step 7: Commit locally**

```bash
git add src/services/translationEngine.ts src/services/engines/deeplEngine.ts tests/conversation-core.test.mjs
git commit -m "feat: define the translation engine interface with a DeepL implementation"
```

---

## Task 4: Output routing and bounded queue

Routes each phrase to the correct destination and serialises synthesis. The spec is
explicit that a growing backlog must be surfaced and never silently dropped.

**Files:**
- Modify: `src/services/translationQueue.ts`
- Create: `src/services/outputRouter.ts`
- Test: `tests/conversation-core.test.mjs`

- [ ] **Step 1: Write the failing tests**

Append to `tests/conversation-core.test.mjs`:

```javascript
test('your own speech goes to the phone speaker and theirs to your earbuds', () => {
    const { destinationFor } = load()('src/services/outputRouter.ts');
    assert.equal(destinationFor(true), 'speaker');
    assert.equal(destinationFor(false), 'earbuds');
});

test('an unresolved speaker routes to the earbuds, never the speaker', () => {
    const { destinationFor } = load()('src/services/outputRouter.ts');
    assert.equal(destinationFor(null), 'earbuds', 'broadcasting an unidentified voice aloud is the unsafe failure');
});

test('phrases are spoken one at a time in arrival order', async () => {
    const { OutputQueue } = load()('src/services/outputRouter.ts');
    const order = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const queue = new OutputQueue(async job => { if (job.text === 'first') await gate; order.push(job.text); }, { maxDepth: 5, onBacklog: () => {} });
    queue.enqueue({ id: '1', text: 'first', language: 'ZH', destination: 'earbuds' });
    queue.enqueue({ id: '2', text: 'second', language: 'ZH', destination: 'earbuds' });
    assert.deepEqual(order, []);
    release(); await tick(); await tick();
    assert.deepEqual(order, ['first', 'second']);
});

test('a growing backlog is reported and nothing is discarded', async () => {
    const { OutputQueue } = load()('src/services/outputRouter.ts');
    const depths = [];
    const done = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const queue = new OutputQueue(async job => { if (job.text === 'a') await gate; done.push(job.text); }, { maxDepth: 2, onBacklog: depth => depths.push(depth) });
    for (const text of ['a', 'b', 'c', 'd']) queue.enqueue({ id: text, text, language: 'ZH', destination: 'earbuds' });
    assert.ok(depths.length > 0, 'the backlog was surfaced');
    release(); await tick(); await tick(); await tick(); await tick();
    assert.deepEqual(done, ['a', 'b', 'c', 'd'], 'every phrase was still spoken');
});

test('cancelling clears pending speech and reports an empty depth', async () => {
    const { OutputQueue } = load()('src/services/outputRouter.ts');
    const done = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const queue = new OutputQueue(async job => { if (job.text === 'a') await gate; done.push(job.text); }, { maxDepth: 5, onBacklog: () => {} });
    queue.enqueue({ id: 'a', text: 'a', language: 'ZH', destination: 'earbuds' });
    queue.enqueue({ id: 'b', text: 'b', language: 'ZH', destination: 'earbuds' });
    queue.cancel();
    release(); await tick(); await tick();
    assert.equal(done.includes('b'), false, 'pending speech was dropped by an explicit cancel');
    assert.equal(queue.depth, 0);
});

test('a synthesis failure does not stall the phrases behind it', async () => {
    const { OutputQueue } = load()('src/services/outputRouter.ts');
    const done = [];
    const failures = [];
    const queue = new OutputQueue(async job => {
        if (job.text === 'bad') throw new Error('voice unavailable');
        done.push(job.text);
    }, { maxDepth: 5, onBacklog: () => {}, onError: error => failures.push(error.message) });
    queue.enqueue({ id: '1', text: 'bad', language: 'ZH', destination: 'earbuds' });
    queue.enqueue({ id: '2', text: 'good', language: 'ZH', destination: 'earbuds' });
    await tick(); await tick(); await tick();
    assert.deepEqual(done, ['good']);
    assert.deepEqual(failures, ['voice unavailable']);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm.cmd test`
Expected: FAIL, `src/services/outputRouter.ts` cannot be loaded.

- [ ] **Step 3: Add a depth getter to the existing queue**

Modify `src/services/translationQueue.ts`. After the `enqueue` method, add:

```typescript
    /** Pending count, so callers can surface a backlog instead of hiding it. */
    get pending(): number { return this.pendingItems.length; }
```

In the same file rename the private field `pending` to `pendingItems` so the getter name is
free. Rename the private field `pending` to `pendingItems` everywhere it appears so the getter
name is free, then add the getter. The complete resulting class is shown below; replace the
whole class body with it rather than editing occurrence by occurrence:

```typescript
/** Serial work with cancellation: completed utterances must never overwrite each other. */
export class TranslationQueue<T> {
    private pendingItems: T[] = [];
    private active = false;
    private cancelled = false;
    constructor(private work: (item: T) => Promise<void>, private onError: (error: unknown) => void) {}

    /** Preserve every final utterance in arrival order. */
    enqueue(item: T): void {
        if (this.cancelled) return;
        this.pendingItems.push(item);
        void this.drain();
    }

    /** Pending count, so callers can surface a backlog instead of hiding it. */
    get pending(): number { return this.pendingItems.length; }

    /** Callers also invalidate the already-running request. */
    cancel(): void { this.cancelled = true; this.pendingItems = []; }

    /** Isolate failures so one rejection cannot stall the session. */
    private async drain(): Promise<void> {
        if (this.active || this.cancelled) return;
        this.active = true;
        try {
            while (this.pendingItems.length && !this.cancelled) {
                const item = this.pendingItems.shift()!;
                try { await this.work(item); } catch (error) { this.onError(error); }
            }
        } finally { this.active = false; }
    }
}
```

- [ ] **Step 4: Write the output queue**

Create `src/services/outputRouter.ts`:

```typescript
import { TranslationQueue } from './translationQueue';

export type Destination = 'earbuds' | 'speaker';
export interface SpeechJob {
    id: string;
    text: string;
    /** Catalogue identifier or provider code for the voice to use. */
    language: string;
    destination: Destination;
}
export interface OutputOptions {
    /** Depth at which the interface must show the listener that playback is behind. */
    maxDepth: number;
    onBacklog: (depth: number) => void;
    onError?: (error: Error) => void;
}

/**
 * An unidentified voice must never be broadcast from the phone speaker, so anything that
 * is not confidently the wearer is treated as the other party and goes to the earbuds.
 */
export function destinationFor(isSelf: boolean | null): Destination {
    return isSelf === true ? 'speaker' : 'earbuds';
}

/**
 * Serialises synthesis so two translations never overlap, and reports a backlog rather
 * than discarding speech. Dropping or summarising a phrase would hide from the listener
 * that they missed something, which is worse than being late.
 */
export class OutputQueue {
    private queue: TranslationQueue<SpeechJob>;
    private outstanding = 0;

    constructor(speak: (job: SpeechJob) => Promise<void>, private options: OutputOptions) {
        this.queue = new TranslationQueue<SpeechJob>(
            async job => {
                try { await speak(job); }
                finally { this.outstanding = Math.max(0, this.outstanding - 1); }
            },
            error => this.options.onError?.(error instanceof Error ? error : new Error(String(error))),
        );
    }

    /** Current number of phrases waiting or in flight. */
    get depth(): number { return this.outstanding; }

    /** Always accepted. Exceeding the depth raises a warning, never a silent drop. */
    enqueue(job: SpeechJob): void {
        this.outstanding++;
        if (this.outstanding > this.options.maxDepth) this.options.onBacklog(this.outstanding);
        this.queue.enqueue(job);
    }

    /** Explicit user action only, such as ending the session. */
    cancel(): void {
        this.queue.cancel();
        this.outstanding = 0;
    }
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm.cmd test`
Expected: PASS. Twenty-five new tests, plus the existing 24, so 49 total with 0 failures.

- [ ] **Step 6: Verify the full suite, typecheck and lint**

Run: `npm.cmd run typecheck` then `npm.cmd run lint` then `npm.cmd test`
Expected: no output from the first two; 49 passing tests from the third.

- [ ] **Step 7: Confirm nothing regressed in the existing app**

The rename inside `translationQueue.ts` touches a file `useTranslation.ts` depends on.
Run: `npm.cmd run typecheck`
Expected: exit 0, proving the rename did not leak into callers, because `pendingItems` is
private and only the new public `pending` getter was added.

- [ ] **Step 8: Commit locally**

```bash
git add src/services/outputRouter.ts src/services/translationQueue.ts tests/conversation-core.test.mjs
git commit -m "feat: route and serialise translated speech with visible backlog"
```

---

## Definition of done

- [ ] 49 tests pass under `npm.cmd test`.
- [ ] `npm.cmd run typecheck` and `npm.cmd run lint` both exit 0 with no output.
- [ ] No file created by this plan exceeds 200 lines.
- [ ] No native code, no UI, and no change in behaviour of the existing turn-based screen.

## What this plan deliberately leaves out

- **Wiring into the app.** Nothing imports these modules yet. They are consumed in plan 4.
- **The on-device translation engine.** ML Kit needs a native binding; it arrives in plan 2
  behind the interface defined here.
- **Voiceprint enrolment and speaker verification.** Plan 3. `destinationFor` already
  accepts the `null` that an unresolved speaker will produce.
- **Adaptive commitment policies.** The spec defers wait-k and similar to rung 2 or 3.
  `CommitPolicy` is a parameter so a different policy is a construction argument, not a
  rewrite.
