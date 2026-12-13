import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RecognitionService } from '../services/recognitionService';
import { InstallProgress, RecognitionInstallService } from '../services/recognitionInstallService';
import { isLlmInstalled, supportsLlm } from '../services/engines/llmEngine';
import { Action } from './Controls';
import { describeProgress, Ready, SettingRow } from './SettingsParts';

type Pack = 'base' | 'sentence' | 'speaker' | 'translation' | 'listen';

/**
 * Offline speech recognition files.
 *
 * A clean install cannot be provisioned from a computer, so the pinned files download here,
 * once, while connected. The base pack is required for hands-free; the sentence-accuracy pack
 * (SenseVoice and a speech detector) is optional and improves finished sentences. Closing
 * Settings cancels; a partial file is kept and resumes.
 *
 * Renders rows for the "Offline packs" card. A pack is offered only once the pack it depends on is installed.
 */
export function OfflineRecognition() {
    const service = useRef(new RecognitionService()).current;
    const mounted = useRef(true);
    const [ready, setReady] = useState<boolean | null>(null);
    const [sentenceReady, setSentenceReady] = useState<boolean | null>(null);
    const [speakerReady, setSpeakerReady] = useState<boolean | null>(null);
    const [translationReady, setTranslationReady] = useState<boolean | null>(null);
    const [listenReady, setListenReady] = useState<boolean | null>(null);
    const [busy, setBusy] = useState<Pack | null>(null);
    const [progress, setProgress] = useState<InstallProgress | null>(null);
    const [error, setError] = useState('');

    const refresh = useCallback(async () => {
        try {
            const [present, sentence, speaker, translation, listen] = await Promise.all([service.ready(), service.sentenceReady(), service.speakerReady(), isLlmInstalled(), service.listenReady()]);
            if (mounted.current) { setReady(present); setSentenceReady(sentence); setSpeakerReady(speaker); setTranslationReady(translation); setListenReady(listen); }
        } catch { if (mounted.current) { setReady(false); setSentenceReady(false); setSpeakerReady(false); setTranslationReady(false); setListenReady(false); } }
    }, [service]);

    useEffect(() => {
        mounted.current = true;
        void refresh();
        return () => { mounted.current = false; void RecognitionInstallService.cancel(); };
    }, [refresh]);

    const download = async (pack: Pack) => {
        setBusy(pack); setError(''); setProgress(null);
        try { await RecognitionInstallService.install(value => { if (mounted.current) setProgress(value); }, pack); }
        catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : 'The speech files could not be installed.'); }
        finally {
            if (mounted.current) { setBusy(null); setProgress(null); }
            await refresh();
        }
    };

    if (!RecognitionInstallService.available()) return <SettingRow title="Speech recognition" detail="Needs the Android build." />;

    /** One pack: a tick when installed, a download when not, progress and Cancel while it downloads. */
    const pack = (id: Pack, title: string, installed: boolean | null, about: string) => {
        const downloading = busy === id;
        return <SettingRow key={id} title={title} live={downloading}
            detail={installed === null ? 'Checking…' : downloading ? describeProgress(progress) : installed ? undefined : about}
            trailing={installed ? <Ready /> : installed === null ? undefined : downloading
                ? <Action compact secondary label="Cancel" accessibilityLabel={`Cancel the ${title.toLowerCase()} download`} onPress={() => void RecognitionInstallService.cancel()} />
                : <Action compact secondary label="Download" accessibilityLabel={`Download ${title.toLowerCase()}`} disabled={busy !== null} onPress={() => void download(id)} />} />;
    };

    return <>
        {pack('base', 'Speech recognition', ready, 'Needed for hands-free. 200 MB.')}
        {ready === true && pack('sentence', 'Sentence accuracy', sentenceReady, 'Optional, 240 MB. More accurate finished sentences.')}
        {/* Listen needs the sentence pack's speech detector, so the listening pack is offered after it. */}
        {ready === true && sentenceReady === true && pack('listen', 'Chinese listening', listenReady, 'Optional, 1.2 GB. Far more accurate Chinese and Henan dialect in Listen, about a second later.')}
        {ready === true && pack('speaker', 'Voice identity', speakerReady, 'Optional, 28 MB. Recognises a voice when it returns.')}
        {ready === true && supportsLlm() && pack('translation', 'Translation accuracy', translationReady, 'Optional, 1.9 GB. Keeps Chinese and English meaning the basic translator loses.')}
        {!!error && <SettingRow title="Download failed" error={error} />}
    </>;
}
