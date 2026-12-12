import { Audio } from 'expo-av';
import { AppState, PermissionsAndroid, Platform } from 'react-native';

/**
 * Android launches its permission activity even when a permission is already
 * granted, which pauses the app for a few frames. Screens that stop recording
 * on an app-state change must not mistake that flash for the user leaving, so
 * requests are counted here and the fast path avoids the activity entirely.
 */
let outstanding = 0;

/** True while a system permission dialog may be pausing the app. */
export function isRequestingPermission(): boolean { return outstanding > 0; }

/** Ask only when the permission is missing; an existing grant must never pause the app. */
export async function ensureMicrophonePermission(): Promise<boolean> {
    if ((await Audio.getPermissionsAsync()).granted) return true;
    outstanding++;
    try {
        const result = await Audio.requestPermissionsAsync();
        // Leaving the app while the dialog is open must not start recording on return.
        return result.granted && AppState.currentState === 'active';
    } finally { outstanding--; }
}

/**
 * Ask once per start to show the listening notification (Android 13+). Never blocks a start:
 * background listening works without it, only the notification and its Stop button are hidden.
 */
export async function ensureNotificationPermission(): Promise<void> {
    if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return;
    const permission = 'android.permission.POST_NOTIFICATIONS' as Parameters<typeof PermissionsAndroid.request>[0];
    try {
        if (await PermissionsAndroid.check(permission)) return;
        outstanding++;
        try { await PermissionsAndroid.request(permission); } finally { outstanding--; }
    } catch { /* A refused or failed request leaves listening as it was. */ }
}
