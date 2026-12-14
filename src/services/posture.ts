import { useEffect, useRef, useState } from 'react';
import { NativeEventEmitter, NativeModules, Platform } from 'react-native';

/**
 * Whether the phone lies flat between two people or is held up by one, from its tilt.
 *
 * Flat, Face to face splits the screen; picked up, it shows only the wearer's half, upright and full size,
 * so nobody hunts for a mode when they lift the phone to read closely. The native side only reports the
 * angle between the screen and the ground; the decision lives here, where it can be tested.
 *
 * Invariants: a tilt between the two thresholds keeps the current posture (hysteresis), and a change
 * must hold for HOLD_MS before it counts, so a nudge across the table or a hand resting on the phone never
 * flips the layout. A build without the native module always reads flat, which is the old layout.
 */
export const FLAT_BELOW = 25;
export const HELD_ABOVE = 40;
export const HOLD_MS = 800;

export interface PostureState { flat: boolean; candidate: boolean; since: number; }

export const INITIAL_POSTURE: PostureState = { flat: true, candidate: true, since: 0 };

/** The next posture for a tilt in degrees (0 lying flat, 90 upright) read at `now` milliseconds. */
export function nextPosture(state: PostureState, tilt: number, now: number): PostureState {
    const reading = tilt < FLAT_BELOW ? true : tilt > HELD_ABOVE ? false : state.candidate;
    if (reading !== state.candidate) return { flat: state.flat, candidate: reading, since: now };
    if (reading !== state.flat && now - state.since >= HOLD_MS) return { flat: reading, candidate: reading, since: state.since };
    return state;
}

function bridge(): { start: () => void; stop: () => void } | null {
    const module = NativeModules.Posture;
    return Platform.OS === 'android' && typeof module?.start === 'function' ? module : null;
}

/** True while the phone lies flat; follows the tilt only while `watching`, otherwise reads flat. */
export function useFlat(watching: boolean): boolean {
    const [flat, setFlat] = useState(true);
    const state = useRef(INITIAL_POSTURE);
    useEffect(() => {
        const native = bridge();
        if (!watching || !native) { setFlat(true); return; }
        state.current = INITIAL_POSTURE;
        const subscription = new NativeEventEmitter(NativeModules.Posture).addListener('postureTilt', (tilt: number) => {
            state.current = nextPosture(state.current, tilt, Date.now());
            setFlat(state.current.flat);
        });
        native.start();
        return () => { subscription.remove(); native.stop(); setFlat(true); };
    }, [watching]);
    return flat;
}
