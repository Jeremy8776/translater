import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Action } from './Controls';
import { Ready, SettingRow } from './SettingsParts';
import { downloadOnDevicePacks, isOnDeviceReady, supportsOnDevice } from '../services/engines/onDeviceEngine';
import { getLanguage } from '../config/languages';

interface Props { leftLang: string; rightLang: string; }

/**
 * Offline language packs.
 *
 * Without this the on-device engine reports itself unready forever and the cloud silently
 * covers for it, so the app appears to work while the offline promise is hollow. The state
 * is shown plainly for the same reason: a session that claims to run without a connection
 * has to be able to prove it.
 */
export function OfflineTranslation(props: Props) {
    const mounted = useRef(true);
    const [ready, setReady] = useState<boolean | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const pair = `${getLanguage(props.leftLang)?.name ?? props.leftLang} and ${getLanguage(props.rightLang)?.name ?? props.rightLang}`;

    const refresh = useCallback(async () => {
        try {
            const value = await isOnDeviceReady(props.leftLang, props.rightLang);
            if (mounted.current) setReady(value);
        } catch { if (mounted.current) setReady(false); }
    }, [props.leftLang, props.rightLang]);

    useEffect(() => {
        mounted.current = true;
        if (supportsOnDevice()) void refresh();
        return () => { mounted.current = false; };
    }, [refresh]);

    const download = async () => {
        setBusy(true);
        setError('');
        try {
            await downloadOnDevicePacks(props.leftLang, props.rightLang);
            await refresh();
        } catch (failure) {
            if (mounted.current) setError(failure instanceof Error ? failure.message : 'The language packs could not be downloaded.');
        } finally { if (mounted.current) setBusy(false); }
    };

    if (!supportsOnDevice()) return <SettingRow title="Language packs" detail="Needs the Android build." />;

    return <SettingRow title="Language packs" error={error}
        detail={ready === null ? 'Checking…' : busy ? `${pair}. Downloading…` : ready ? pair : `${pair}. 30 MB each.`}
        trailing={ready ? <Ready /> : ready === null ? undefined
            : <Action compact secondary loading={busy} disabled={busy} label="Download" accessibilityLabel="Download language packs" onPress={() => void download()} />} />;
}
