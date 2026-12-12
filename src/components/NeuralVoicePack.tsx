import React, { useCallback, useEffect, useRef, useState } from 'react';
import { OfflineSpeechService } from '../services/offlineSpeechService';
import { InstallProgress, RecognitionInstallService } from '../services/recognitionInstallService';
import { Action } from './Controls';
import { describeProgress, Ready, SettingRow } from './SettingsParts';

/**
 * The optional neural voice pack: voices the app makes itself, on the phone, instead of Android's.
 *
 * It downloads here, once, like the recognition packs (pinned and checked by the same installer). Installing
 * it changes nothing by itself: the voices appear under Voices, marked "neural voice", and speak only when
 * chosen. A line a neural voice cannot read (a name its dictionary lacks) is spoken by the phone's own voice.
 */
export function NeuralVoicePack() {
    const mounted = useRef(true);
    const [ready, setReady] = useState<boolean | null>(null);
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState<InstallProgress | null>(null);
    const [error, setError] = useState('');

    const refresh = useCallback(async () => {
        const voices = await OfflineSpeechService.neuralVoices().catch(() => [] as string[]);
        if (mounted.current) setReady(voices.length > 0);
    }, []);

    useEffect(() => {
        mounted.current = true;
        void refresh();
        return () => { mounted.current = false; };
    }, [refresh]);

    const download = async () => {
        setBusy(true); setError(''); setProgress(null);
        try { await RecognitionInstallService.install(value => { if (mounted.current) setProgress(value); }, 'voice'); }
        catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : 'The voice files could not be installed.'); }
        finally {
            if (mounted.current) { setBusy(false); setProgress(null); }
            await refresh();
        }
    };

    // An older build has no pack to offer; the phone's own voices are the whole story there.
    if (!RecognitionInstallService.available() || ready === null) return null;
    return <SettingRow title="Neural voices" live={busy} error={error}
        detail={busy ? describeProgress(progress) : ready ? 'Choose them below.' : 'Optional, 200 MB. More natural English and Chinese voices, made on this phone.'}
        trailing={ready ? <Ready /> : busy
            ? <Action compact secondary label="Cancel" accessibilityLabel="Cancel the neural voices download" onPress={() => void RecognitionInstallService.cancel()} />
            : <Action compact secondary label="Download" accessibilityLabel="Download neural voices" onPress={() => void download()} />} />;
}
