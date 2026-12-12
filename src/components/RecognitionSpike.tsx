import React, { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { RecognitionMetrics, RecognitionService } from '../services/recognitionService';
import { isRequestingPermission } from '../services/permissionService';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { Action } from './Controls';
import { TTSService } from '../services/ttsService';
import { PreferencesService } from '../services/preferencesService';

/** A bounded recognition experiment, kept separate from translation and speech playback. */
export function RecognitionSpike() {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const service = useRef(new RecognitionService()).current;
    const mounted = useRef(false);
    const available = RecognitionService.available();
    const [ready, setReady] = useState(false);
    const [running, setRunning] = useState(false);
    const [checking, setChecking] = useState(false);
    const [seconds, setSeconds] = useState(30);
    const [metrics, setMetrics] = useState<RecognitionMetrics | null>(null);
    const [partial, setPartial] = useState('');
    const [phrases, setPhrases] = useState<string[]>([]);
    const [error, setError] = useState('');
    const [speaking, setSpeaking] = useState(false);

    /**
     * Speak a known sentence through the phone speaker while capture is running, so the
     * recognizer can be proven to transcribe without a person present. Clean synthesised
     * speech is easier than a real voice in a room, so a caption here shows the pipeline
     * works end to end, not that conversational accuracy is acceptable.
     *
     * This is also the loopback the design's feedback test needs: the phone hears its own
     * output, which is exactly the path echo control has to defeat later.
     */
    const speakProbe = async (text: string, language: string) => {
        setSpeaking(true);
        try { await TTSService.speak(text, '', language); }
        catch { if (mounted.current) setError('The device voice could not play the test phrase.'); }
        finally { if (mounted.current) setSpeaking(false); }
    };

    /** Readiness checks never initiate a model download or microphone capture. */
    const refresh = async () => {
        try { const present = await service.ready(); if (mounted.current) setReady(present); }
        catch { if (mounted.current) setError('Could not check the local speech files.'); }
    };
    useEffect(() => {
        mounted.current = true;
        void refresh();
        const subscription = AppState.addEventListener('change', state => {
            if (state !== 'active' && !isRequestingPermission()) { void service.stop(); setRunning(false); }
        });
        return () => { mounted.current = false; subscription.remove(); void service.stop(); };
    }, [service]);

    /** Replace earlier measurements so they cannot be mistaken for a new test. */
    const start = async () => {
        setRunning(true); setError(''); setMetrics(null); setPhrases([]); setPartial('');
        try {
            const processing = await PreferencesService.getMicrophoneProcessing();
            const record = await PreferencesService.getRecordSessions();
            const started = await service.start(seconds, {
                text: value => {
                    if (!mounted.current) return;
                    if (value.isFinal) { setPhrases(current => [...current, value.text].slice(-8)); setPartial(''); }
                    else setPartial(value.text);
                },
                metrics: value => { if (mounted.current) setMetrics(previous => ({ ...previous, ...value })); },
                end: failure => { if (mounted.current) { setRunning(false); setPartial(''); setError(failure || ''); } },
            }, processing, record);
            if (!started && mounted.current) setRunning(false);
        } catch (failure) {
            if (mounted.current) { setRunning(false); setError(failure instanceof Error ? failure.message : 'Local recognition could not start.'); }
        }
    };
    const stop = async () => { await service.stop(); if (mounted.current) { setRunning(false); setPartial(''); } };
    /** The model check isolates installation failures from microphone or acoustic failures. */
    const checkModel = async () => {
        setChecking(true); setError(''); setMetrics(null);
        try { const result = await service.checkModel(); if (mounted.current) setMetrics(result); }
        catch { if (mounted.current) setError('The model could not load. Check the installed speech files and Android build.'); }
        finally { if (mounted.current) setChecking(false); }
    };
    const thermal = ['None', 'Light', 'Moderate', 'Severe', 'Critical', 'Emergency', 'Shutdown'];
    return <View style={styles.section}>
        <Text style={styles.heading}>Local speech test</Text>
        <Text style={styles.hint}>Captions only, no translation or playback.</Text>
        {!available ? <Text style={styles.hint}>Requires the updated Android development build.</Text> : <>
            {!ready && <><Text style={styles.hint}>Download the speech files first.</Text>
                <Action secondary label="Check speech files" onPress={() => void refresh()} /></>}
            <Action secondary label={checking ? 'Checking model…' : 'Check model without microphone'} disabled={!ready || running || checking} onPress={() => void checkModel()} />
            <Action secondary label={seconds === 30 ? 'Duration: 30 seconds' : 'Duration: 10 minutes'} disabled={running || checking} onPress={() => setSeconds(seconds === 30 ? 600 : 30)} />
            {running ? <Action label="Stop local speech test" icon="stop" onPress={() => void stop()} />
                : <Action label="Start local speech test" icon="mic-outline" disabled={!ready || checking} onPress={() => void start()} />}
            {running && <><Action secondary label={speaking ? 'Playing test phrase…' : 'Play an English test phrase'} disabled={speaking}
                onPress={() => void speakProbe('The train to the airport leaves at half past four.', 'ENGLISH')} />
            <Action secondary label={speaking ? 'Playing test phrase…' : 'Play a Chinese test phrase'} disabled={speaking}
                onPress={() => void speakProbe('我们今天晚上去吃饭。', 'CHINESE')} /></>}
            {running && !metrics && <Text style={styles.hint}>Verifying speech files and opening the model…</Text>}
            {(phrases.length > 0 || !!partial) && <View style={styles.section}>
                <Text style={styles.hint}>Recent captions · last eight phrases</Text>
                {phrases.map((text, index) => <Text key={index} style={styles.body}>{text}</Text>)}
                {!!partial && <Text style={styles.hint}>{partial} …</Text>}
            </View>}
            {metrics && <View style={styles.section}>
                <Text style={styles.body}>{running ? 'Live' : 'Last test'} · {metrics.audioSeconds.toFixed(1)} seconds of audio</Text>
                <Text style={styles.hint}>Recognition work / audio time: {metrics.realTimeFactor?.toFixed(3) ?? 'Waiting'} · below 1 means work took less time than the audio</Text>
                <Text style={styles.hint}>Model load: {metrics.loadMs.toFixed(0)} ms · verification: {metrics.verificationMs.toFixed(0)} ms</Text>
                <Text style={styles.hint}>First caption after capture began: {metrics.firstPartialSinceCaptureMs === null ? (running ? 'Waiting' : 'No caption produced') : `${metrics.firstPartialSinceCaptureMs.toFixed(0)} ms`}. Includes any silence before you spoke.</Text>
                <Text style={styles.hint}>Peak whole-app memory: {metrics.peakProcessPssMb.toFixed(0)} MB · heat: {metrics.thermalStatus === null ? 'Unknown' : thermal[metrics.thermalStatus] || 'Unknown'}</Text>
                {metrics.inputGainDb !== undefined && <Text style={styles.hint}>Boost for distant voices: +{metrics.inputGainDb.toFixed(0)} dB · room noise: {metrics.noiseFloorDb?.toFixed(0) ?? '?'} dB</Text>}
                <Text style={styles.hint}>Input: {metrics.input || 'Unreported'}{metrics.phoneMicrophone ? ' · phone microphone confirmed' : ' · phone route not confirmed'}</Text>
            </View>}
        </>}
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        <Text style={styles.hint}>Audio stays on the phone.</Text>
    </View>;
}

/** Diagnostic states follow the existing theme and spacing. */
const createStyles = (t: AppTheme) => StyleSheet.create({
    section: { gap: t.spacing.md },
    heading: { fontSize: t.typography.sizes.body, fontWeight: t.typography.weight.bold, color: t.colors.textPrimary },
    body: { fontSize: t.typography.sizes.body, color: t.colors.textPrimary },
    hint: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight },
    error: { fontSize: t.typography.sizes.small, color: t.colors.error },
});
