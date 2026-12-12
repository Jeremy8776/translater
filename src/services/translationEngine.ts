export interface TranslationRequest {
    text: string;
    /** Language catalogue identifiers, not provider codes. */
    from: string;
    to: string;
    signal?: AbortSignal;
    /** Earlier lines in the same source language, oldest first; engines that cannot use it ignore it. */
    context?: string[];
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
    /** Resolve asynchronous readiness before a session chooses its first engine. */
    prepare?(): Promise<void>;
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

    /** Return a snapshot so callers cannot mutate registration order. */
    list(): TranslationEngine[] { return [...this.engines.values()]; }

    /** Resolve an explicit choice without silently changing providers. */
    get(id: string): TranslationEngine | undefined { return this.engines.get(id); }

    /**
     * Every engine is offline: DeepL was removed once Hy-MT2 covered English and Chinese and ML Kit covered the
     * rest, because a cloud translator cannot be reached in China and is the one thing that would need a network.
     */
    select(preferOffline: boolean): TranslationEngine {
        const ready = this.list().filter(engine => engine.isReady());
        const preferred = ready.find(engine => engine.offline === preferOffline);
        const chosen = preferred ?? ready.find(engine => engine.offline);
        if (!chosen) throw new Error('No translation engine is ready. Check Settings.');
        return chosen;
    }
}
