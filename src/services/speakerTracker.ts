import { cosineSimilarity } from './speakerVerification';

export interface SpeakerMatch {
    /** Stable only within the current conversation; aliases are a separate user decision. */
    id: string | null;
    confidence: 'learning' | 'stable' | 'unresolved';
    similarity: number | null;
}

interface Profile { id: string; centroid: number[]; observations: number; }

export interface TrackerOptions {
    matchThreshold: number;
    ambiguityFloor: number;
    stableObservations: number;
    maxProfiles: number;
}

export const DEFAULT_TRACKER_OPTIONS: TrackerOptions = {
    // Deliberately conservative until a representative multi-speaker corpus calibrates the operating point.
    matchThreshold: 0.72,
    ambiguityFloor: 0.58,
    stableObservations: 2,
    maxProfiles: 8,
};

function normalise(vector: number[]): number[] {
    const magnitude = Math.sqrt(vector.reduce((total, value) => total + value * value, 0));
    return magnitude === 0 ? [] : vector.map(value => value / magnitude);
}

/**
 * Conservative online clustering for multi-speaker conversation. A voice is not promoted until
 * it has repeated; an ambiguous segment is left unresolved and never contaminates a profile.
 */
export class SpeakerTracker {
    private profiles: Profile[] = [];
    private nextId = 1;

    constructor(private options: TrackerOptions = DEFAULT_TRACKER_OPTIONS) {}

    identify(raw: number[]): SpeakerMatch {
        if (!raw.length || raw.some(value => !Number.isFinite(value))) return this.unresolved(null);
        const vector = normalise(raw);
        if (!vector.length) return this.unresolved(null);
        const candidates = this.profiles
            .filter(profile => profile.centroid.length === vector.length)
            .map(profile => ({ profile, similarity: cosineSimilarity(profile.centroid, vector) }))
            .sort((left, right) => right.similarity - left.similarity);
        const best = candidates[0];

        if (best && best.similarity >= this.options.matchThreshold) {
            best.profile.centroid = normalise(best.profile.centroid.map((value, index) =>
                (value * best.profile.observations + vector[index]) / (best.profile.observations + 1)));
            best.profile.observations++;
            return {
                id: best.profile.id,
                confidence: best.profile.observations >= this.options.stableObservations ? 'stable' : 'learning',
                similarity: best.similarity,
            };
        }

        // A near match may be noise, overlap or a similar voice. Refuse rather than creating a
        // self-reinforcing identity from it.
        if (best && best.similarity >= this.options.ambiguityFloor) return this.unresolved(best.similarity);
        if (this.profiles.length >= this.options.maxProfiles) return this.unresolved(best?.similarity ?? null);
        const profile = { id: `voice-${this.nextId++}`, centroid: vector, observations: 1 };
        this.profiles.push(profile);
        return { id: profile.id, confidence: 'learning', similarity: best?.similarity ?? null };
    }

    reset(): void { this.profiles = []; this.nextId = 1; }

    private unresolved(similarity: number | null): SpeakerMatch {
        return { id: null, confidence: 'unresolved', similarity };
    }
}
