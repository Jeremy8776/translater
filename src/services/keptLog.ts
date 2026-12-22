import { NativeModules, Platform } from 'react-native';

/**
 * The log that stays on the phone while "Save audio for replay testing" is on, and what is saved so far.
 *
 * Built for weeks away from a computer: Android's own log holds a few hours. Native keeps the lines
 * (KeptLogModule); this only switches it and words the total, so the wearer can see it is working.
 * Nothing here deletes anything.
 */
export interface KeptUsage { soundBytes: number; soundSeconds: number; roomSeconds: number; since: number; }

function hours(seconds: number): string {
    const value = seconds / 3600;
    return value < 1 ? `${Math.round(seconds / 60)} minutes` : `${value < 10 ? value.toFixed(1) : Math.round(value)} hours`;
}

export function describeKept({ soundBytes, soundSeconds, roomSeconds, since }: KeptUsage): string {
    // Under the half hour a recording may take, native keeps the results without sound.
    const room = roomSeconds < 1800 ? 'Storage is low, so sound is not being saved. The words and the log still are.' : `Room for about ${hours(roomSeconds)} more.`;
    if (soundSeconds <= 0) return room;
    const from = new Date(since);
    const date = [from.getDate(), from.getMonth() + 1].map(part => String(part).padStart(2, '0')).join('/') + `/${from.getFullYear()}`;
    return `${hours(soundSeconds)} saved since ${date} (${(soundBytes / 1e9).toFixed(1)} GB). ${room}`;
}

export const KeptLog = {
    /** True when the log is now being kept; false when off, on the web, or on a build without the bridge. */
    async keep(on: boolean): Promise<boolean> {
        if (Platform.OS !== 'android' || typeof NativeModules.KeptLog?.keep !== 'function') return false;
        try { return Boolean(await NativeModules.KeptLog.keep(on)); } catch { return false; }
    },

    /** What is saved and how much more fits, or nothing when the phone cannot say. */
    async summary(): Promise<string> {
        if (Platform.OS !== 'android' || typeof NativeModules.KeptLog?.usage !== 'function') return '';
        try { return describeKept(await NativeModules.KeptLog.usage()); } catch { return ''; }
    },
};
