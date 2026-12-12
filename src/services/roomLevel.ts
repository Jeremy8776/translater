/**
 * Whether the room is loud enough for Listen to work, from the levels the recogniser already reports.
 *
 * Measured on the S24 with desktop speakers (docs/FLUID_INTERPRETATION.md): at 12 to 17 dB between speech and the
 * room's noise floor recognition scored 8%, at 7 to 11 dB it scored 19%, at about 5 dB it scored 75% with ten of
 * eighteen lines producing nothing, and at about 2 dB nothing was recognised at all. Below the quiet threshold the
 * app produces silence with no explanation, so it says so instead.
 *
 * Two thresholds, so a line does not flicker on one bad second, and a hold so a pause in the conversation is not
 * mistaken for a quiet room.
 */
export const QUIET_SNR_DB = 7;
export const CLEAR_SNR_DB = 10;
export const QUIET_HOLD_MS = 5000;

export class RoomLevel {
    private quietSince: number | null = null;
    private quiet = false;

    /** Levels in dBFS as the recogniser reports them; returns whether the room should be called too quiet. */
    update(inputDb: number | undefined, noiseFloorDb: number | undefined, now: number): boolean {
        if (inputDb === undefined || noiseFloorDb === undefined) return this.quiet;
        const snr = inputDb - noiseFloorDb;
        if (snr >= CLEAR_SNR_DB) {
            this.quietSince = null;
            this.quiet = false;
        } else if (snr < QUIET_SNR_DB) {
            if (this.quietSince === null) this.quietSince = now;
            if (now - this.quietSince >= QUIET_HOLD_MS) this.quiet = true;
        }
        return this.quiet;
    }

    reset(): void {
        this.quietSince = null;
        this.quiet = false;
    }
}
