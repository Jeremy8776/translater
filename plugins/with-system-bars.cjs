const { withAndroidStyles } = require('expo/config-plugins');

/**
 * Android 15 and later enforce edge-to-edge and ignore navigation bar colours, so the only
 * remaining lever is the contrast scrim. Left enabled, the system paints an opaque bar over
 * the app and overrides the user's own navigation bar styling. The app supplies its own
 * background and safe-area insets, so the scrim is both unnecessary and wrong.
 */
const ATTRIBUTES = {
    'android:enforceNavigationBarContrast': 'false',
    'android:enforceStatusBarContrast': 'false',
};

/** Replace matching attributes in place; never append a duplicate item. */
function applyAttributes(style) {
    style.item = (style.item || []).filter(item => !(item.$?.name in ATTRIBUTES));
    for (const [name, value] of Object.entries(ATTRIBUTES)) {
        style.item.push({ $: { name, 'tools:targetApi': '29' }, _: value });
    }
    // A fixed white status bar contradicts the app's own light and dark themes.
    style.item = style.item.filter(item => item.$?.name !== 'android:statusBarColor');
    return style;
}

module.exports = function withSystemBars(config) {
    return withAndroidStyles(config, mod => {
        const styles = mod.modResults.resources.style || [];
        const theme = styles.find(style => style.$?.name === 'AppTheme');
        if (!theme) throw new Error('Cannot find the AppTheme style to configure system bars.');
        applyAttributes(theme);
        return mod;
    });
};
module.exports.applyAttributes = applyAttributes;
