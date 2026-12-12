/**
 * A speaker's voice gender from the clause pitch the recogniser reports (native PitchGender, YIN).
 *
 * Adult men measured 106 to 163 Hz and women 208 to 340 Hz on 14 labelled voices and a live S24 room;
 * a young man's or a child's voice can read as female (docs/FLUID_INTERPRETATION.md). Too few voiced frames
 * gives no verdict, and the translation keeps the default voice rather than guess.
 */
export type VoiceGender = 'male' | 'female';

export const BOUNDARY_HZ = 165;
export const MIN_VOICED_FRAMES = 12;

export function genderFromPitch(pitchHz?: number, voicedFrames?: number): VoiceGender | undefined {
    if (!Number.isFinite(pitchHz) || !Number.isFinite(voicedFrames) || voicedFrames! < MIN_VOICED_FRAMES) return undefined;
    return pitchHz! >= BOUNDARY_HZ ? 'female' : 'male';
}
