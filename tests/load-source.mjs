import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

/** Load TypeScript with explicit boundary mocks; no network, native runtime or stored keys. */
export function sourceLoader(mocks = {}, globals = {}) {
    const cache = new Map();
    function load(relative) {
        const filename = resolve(relative);
        if (cache.has(filename)) return cache.get(filename);
        const output = ts.transpileModule(readFileSync(filename, 'utf8'), {
            // JSX is transpiled so helpers living beside a component can be tested too.
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
        }).outputText;
        const exports = {};
        cache.set(filename, exports);
        vm.runInNewContext(output, {
            exports, module: { exports }, Error, TypeError, Promise, Set, Date, Math, AbortController,
            setTimeout, clearTimeout, ...globals,
            require(name) {
                if (name in mocks) return mocks[name];
                if (name.startsWith('.')) {
                    const base = resolve(dirname(filename), name);
                    return load(existsSync(base + '.tsx') ? base + '.tsx' : base + '.ts');
                }
                throw new Error('Unmocked boundary: ' + name);
            },
        }, { filename });
        return exports;
    }
    return load;
}

