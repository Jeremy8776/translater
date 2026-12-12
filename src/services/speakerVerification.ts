export interface Voiceprint {
    /** Unit-length centroid of the enrolment samples. */
    vector: number[];
    /** How many samples were averaged, so a weak enrolment can be spotted later. */
    samples: number;
    createdAt: number;
}

export interface VerifierOptions {
    /**
     * Cosine similarity above which a voice is accepted as the wearer. Published results
     * for this pipeline put the useful range around 0.7 to 0.75.
     */
    threshold: number;
    /**
     * Hysteresis. Once a speaker is held, they keep the label until similarity falls this
     * far below the threshold, which stops the attribution flapping mid-sentence and
     * sending half an utterance to the wrong output.
     */
    margin: number;
}

export const DEFAULT_VERIFIER_OPTIONS: VerifierOptions = { threshold: 0.72, margin: 0.08 };

/** Minimum agreement between enrolment samples before a profile is trusted. */
export const ENROLMENT_COHERENCE = 0.6;

/** Vectors of differing length cannot be compared; that is a caller error, not a low score. */
export function cosineSimilarity(left: number[], right: number[]): number {
    if (left.length !== right.length || !left.length) {
        throw new Error('Voice samples could not be compared. Enrol your voice again.');
    }
    let dot = 0;
    let leftMagnitude = 0;
    let rightMagnitude = 0;
    for (let index = 0; index < left.length; index++) {
        dot += left[index] * right[index];
        leftMagnitude += left[index] * left[index];
        rightMagnitude += right[index] * right[index];
    }
    const scale = Math.sqrt(leftMagnitude) * Math.sqrt(rightMagnitude);
    return scale === 0 ? 0 : dot / scale;
}

/** Scale a vector to unit length so later comparisons depend on direction, not loudness. */
function normalise(vector: number[]): number[] {
    const magnitude = Math.sqrt(vector.reduce((total, value) => total + value * value, 0));
    return magnitude === 0 ? vector.slice() : vector.map(value => value / magnitude);
}

/**
 * How much the enrolment samples agree with each other. A low score means the recording
 * captured more than one voice, or too much noise, and the resulting profile would match
 * the wrong person. Refusing here is cheaper than a session that misroutes every turn.
 */
export function enrolmentCoherence(samples: number[][]): number {
    if (samples.length < 2) return 1;
    let total = 0;
    let pairs = 0;
    for (let a = 0; a < samples.length; a++) {
        for (let b = a + 1; b < samples.length; b++) {
            total += cosineSimilarity(samples[a], samples[b]);
            pairs++;
        }
    }
    return pairs === 0 ? 1 : total / pairs;
}

/** Average the samples into one unit-length profile, rejecting an incoherent enrolment. */
export function buildVoiceprint(samples: number[][], now: number): Voiceprint {
    if (!samples.length) throw new Error('No voice samples were captured. Try enrolling again.');
    const width = samples[0].length;
    if (samples.some(sample => sample.length !== width)) {
        throw new Error('Voice samples could not be compared. Enrol your voice again.');
    }
    if (enrolmentCoherence(samples) < ENROLMENT_COHERENCE) {
        throw new Error('Those recordings did not sound like the same voice. Enrol somewhere quieter.');
    }
    const mean = new Array(width).fill(0);
    for (const sample of samples) {
        for (let index = 0; index < width; index++) mean[index] += sample[index] / samples.length;
    }
    return { vector: normalise(mean), samples: samples.length, createdAt: now };
}

/**
 * Decides whether the current voice is the wearer's.
 *
 * The answer is deliberately three-valued. An ambiguous score returns null rather than
 * guessing, because the caller routes unresolved speech to the earbuds; guessing wrong in
 * the other direction broadcasts someone else's words out of the phone speaker.
 */
export class SpeakerVerifier {
    private holding = false;
    /** Similarity of the most recent comparison, for a content-free log; null before any. */
    lastScore: number | null = null;

    constructor(
        private profile: Voiceprint | null,
        private options: VerifierOptions = DEFAULT_VERIFIER_OPTIONS,
    ) {}

    /** Replace the enrolled profile, clearing any held attribution. */
    setProfile(profile: Voiceprint | null): void {
        this.profile = profile;
        this.holding = false;
    }

    get enrolled(): boolean { return this.profile !== null; }

    /** A new turn must not inherit the previous speaker's attribution. */
    reset(): void { this.holding = false; }

    /** True for the wearer, false for someone else, null when unenrolled or ambiguous. */
    identify(embedding: number[]): boolean | null {
        if (!this.profile) return null;
        const score = cosineSimilarity(this.profile.vector, embedding);
        this.lastScore = score;
        const floor = this.options.threshold - this.options.margin;
        if (score >= this.options.threshold) { this.holding = true; return true; }
        if (score < floor) { this.holding = false; return false; }
        // Inside the hysteresis band: keep the current attribution rather than flapping.
        return this.holding ? true : null;
    }
}
