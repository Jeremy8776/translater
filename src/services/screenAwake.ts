import { NativeModules, Platform } from 'react-native';

/**
 * Keeps the display on for as long as a listening session is wanted.
 *
 * Where the build cannot listen in the background (an older APK, or Face to face, which is read),
 * recognition only runs while the app is in the foreground, so the display timing out ends the
 * session: listening through a film would stop at the first timeout, long before anyone spoke
 * again. Holding the display is the whole mechanism, and it is held from the moment Start is
 * pressed rather than from the first word, because model loading happens in between.
 *
 * Every call reports whether the display is really held. Failing quietly here is worse than
 * useless: the screen sleeps, listening stops, and nothing on the phone says why. A build without
 * the native bridge is the ordinary case of that, since a new native module needs a real rebuild.
 */
export const ScreenAwake = {
    /** False on the web and on installed builds without the bridge; every call is then a no-op. */
    available(): boolean {
        return Platform.OS === 'android' && typeof NativeModules.ScreenAwake?.setAwake === 'function';
    },

    /** True when the display is now held (or released) as asked; false when it could not be. */
    async set(awake: boolean): Promise<boolean> {
        if (!ScreenAwake.available()) return false;
        try { return Boolean(await NativeModules.ScreenAwake.setAwake(awake)); }
        catch { return false; }
    },
};
