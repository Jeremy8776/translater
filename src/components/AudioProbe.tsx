import React, { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { AUDIO_PROBE_FORMATS, advertisedFormats, AudioInventory, AudioMeasurement, AudioProbeService, inputLabel } from '../services/audioProbeService';
import { isRequestingPermission } from '../services/permissionService';
import { useAppTheme } from '../theme/ThemeContext';
import { AppTheme } from '../theme/theme';
import { Action } from './Controls';
import { TTSService } from '../services/ttsService';

/** Hardware measurements replace assumptions about access to earbud and ANC microphones. */
export function AudioProbe() {
    const { theme } = useAppTheme();
    const styles = createStyles(theme);
    const service = useRef(new AudioProbeService()).current;
    const mounted = useRef(true);
    const [inventory, setInventory] = useState<AudioInventory | null>(null);
    const [device, setDevice] = useState(0);
    const [processing, setProcessing] = useState('speech');
    const [formatIndex, setFormatIndex] = useState(0);
    const format = AUDIO_PROBE_FORMATS[formatIndex];
    const [running, setRunning] = useState(false);
    const [measurement, setMeasurement] = useState<AudioMeasurement | null>(null);
    const [error, setError] = useState('');
    const [finished, setFinished] = useState(false);
    const [speaking, setSpeaking] = useState(false);

    /**
     * Full duplex is the open question this probe exists to answer: the contract requires
     * hearing the room while translated speech plays, and the current design gates capture
     * instead. Playing a known phrase during capture shows whether frames keep arriving and
     * how loudly our own output returns through the microphone.
     */
    const playWhileCapturing = async () => {
        setSpeaking(true);
        try { await TTSService.speak('Testing whether the microphone keeps listening while the phone speaks.', '', 'ENGLISH'); }
        catch { if (mounted.current) setError('The device voice could not play the test phrase.'); }
        finally { if (mounted.current) setSpeaking(false); }
    };
    const available = AudioProbeService.available();

    /** Refresh only while idle so endpoint changes cannot alter an active experiment. */
    const refresh = async () => {
        try { const result = await service.inventory(); if (mounted.current) { setInventory(result); setDevice(0); setError(''); } }
        catch { if (mounted.current) setError('Could not inspect microphones. Reconnect your earbuds and retry.'); }
    };
    useEffect(() => {
        mounted.current = true;
        if (available) void refresh();
        const subscription = AppState.addEventListener('change', state => {
            // A permission dialog briefly pauses the app; only a real departure ends the test.
            if (state !== 'active' && !isRequestingPermission()) { void service.stop(); setRunning(false); }
        });
        return () => { mounted.current = false; subscription.remove(); void service.stop(); };
        // A mounted panel owns one probe service; inventory refresh is also available manually.
    }, [service, available]);

    /** Clear earlier results so a failed start cannot masquerade as a current reading. */
    const start = async () => {
        setError(''); setMeasurement(null); setFinished(false); setRunning(true);
        try {
            const started = await service.start(device, processing,
                value => { if (mounted.current) setMeasurement(value); },
                failure => { if (mounted.current) { setRunning(false); setFinished(true); setError(failure || ''); } }, format);
            if (!started && mounted.current) setRunning(false);
        } catch (failure) {
            if (mounted.current) { setRunning(false); setError(failure instanceof Error ? failure.message : 'Could not start the microphone test.'); }
        }
    };
    const stop = async () => { await service.stop(); if (mounted.current) { setRunning(false); setFinished(true); } };
    const inputs = [{ id: 0, name: 'Let Android choose', type: 0 }, ...(inventory?.inputs || [])];
    const selected = inputs.find(input => input.id === device);
    const modes = inventory?.unprocessed ? ['speech', 'standard', 'unprocessed'] : ['speech', 'standard'];
    const modeLabels: Record<string, string> = { speech: 'Speech recognition', standard: 'Standard microphone', unprocessed: 'Unprocessed requested' };

    return <View style={styles.section}>
        <Text style={styles.heading}>Microphone test</Text>
        <Text style={styles.hint}>Connect your earbuds, place the phone in the centre of the table and ask someone nearby to speak.</Text>
        {!available ? <Text style={styles.hint}>Available in the updated Android build. This browser cannot inspect the phone’s audio routes.</Text> : <>
            <Action secondary label={device === 0 ? 'Input: let Android choose' : selected ? inputLabel(selected) : 'Input disconnected'} disabled={running || !inventory}
                onPress={() => setDevice(inputs[(inputs.findIndex(input => input.id === device) + 1) % inputs.length].id)} />
            <Action secondary label={'Capture: ' + modeLabels[processing]} disabled={running || !inventory}
                onPress={() => setProcessing(modes[(modes.indexOf(processing) + 1) % modes.length])} />
            {AudioProbeService.supportsFormats() && <Action secondary label={`Test format: ${format.sampleRate / 1000} kHz · ${format.channels === 2 ? 'stereo' : 'mono'}`}
                disabled={running} onPress={() => setFormatIndex((formatIndex + 1) % AUDIO_PROBE_FORMATS.length)} />}
            {selected && device !== 0 && <Text style={styles.hint}>Advertised: {advertisedFormats(selected)}. The live recording below confirms what opened.</Text>}
            {inventory?.echoCancelerAvailable !== undefined && <Text style={styles.hint}>Echo cancellation: {inventory.echoCancelerAvailable ? 'available on this phone; not enabled by this test' : 'not reported by this phone'}.</Text>}
            <Text style={styles.hint}>Tap to cycle inputs and capture modes. {inventory?.unprocessed ? 'Android reports support for unprocessed capture.' : 'Unprocessed capture is not reported as supported.'} Bluetooth input selection may be ignored; check the actual input below.</Text>
            {running && <Action secondary disabled={speaking} icon="volume-high-outline"
                label={speaking ? 'Playing through the speaker…' : 'Play audio while capturing'}
                onPress={() => void playWhileCapturing()} />}
            {running ? <Action label="Stop microphone test" icon="stop" onPress={() => void stop()} />
                : <Action label="Start 30-second test" icon="mic-outline" disabled={!inventory} onPress={() => void start()} />}
            {!running && <Action secondary label="Refresh microphones" onPress={() => void refresh()} />}
            {running && !measurement && <Text style={styles.hint}>Opening microphone…</Text>}
            {measurement && <View style={styles.section}>
                <Text style={styles.body}>{finished ? 'Last test' : 'Live capture'} · {measurement.seconds.toFixed(1)} s</Text>
                <Text style={styles.body}>Level {measurement.db.toFixed(0)} dBFS · clipping {measurement.clipping.toFixed(1)}%</Text>
                <Text style={styles.hint}>Actual input: {measurement.route ? inputLabel(measurement.route) : 'Android has not reported a route'}{measurement.routeMatched ? '' : ' · selected input not confirmed'}</Text>
                <Text style={styles.hint}>Echo cancellation: {measurement.echoCancellerEnabled
                    ? 'engaged on this capture'
                    : 'not engaged. Playback will return through the microphone, so hearing the room while the phone speaks is unproven.'}</Text>
                <Text style={styles.hint}>{measurement.sampleRate.toLocaleString()} Hz · {measurement.channels} channels · {measurement.frames.toLocaleString()} audio frames received</Text>
                {measurement.channelLevels && <Text style={styles.hint}>Channel levels: {measurement.channelLevels.map((db, index) => `${index + 1}: ${db.toFixed(0)} dBFS`).join(' · ')}</Text>}
                {measurement.channels === 2 && <Text style={styles.hint}>Channel correlation: {measurement.channelCorrelation == null ? 'not enough varying signal' : measurement.channelCorrelation.toFixed(3)}. Similarity does not prove independent microphones or spatial accuracy.</Text>}
                {measurement.requestedRate !== undefined && <Text style={styles.hint}>Requested {measurement.requestedRate} Hz / {measurement.requestedChannels} channels. Capture format may include Android resampling.</Text>}
                <Text style={styles.hint}>{measurement.mappingAvailable ? measurement.microphones.map(mic => mic.name + ': ' + (mic.mapping.join(', ') || 'mapping unavailable')).join('\n') : 'Android has not supplied active microphone mapping.'}</Text>
                <Text style={styles.hint}>A direct channel label does not prove access to separate ANC microphones. Levels do not measure translation or speech clarity.</Text>
            </View>}
        </>}
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        <Text style={styles.hint}>Audio is measured on the phone, then discarded. Nothing is saved or uploaded. Closing settings or leaving the app stops this test.</Text>
    </View>;
}

/** Reuse the application theme for all diagnostic states. */
const createStyles = (t: AppTheme) => StyleSheet.create({
    section: { gap: t.spacing.md },
    heading: { fontSize: t.typography.sizes.body, fontWeight: t.typography.weight.bold, color: t.colors.textPrimary },
    body: { fontSize: t.typography.sizes.body, color: t.colors.textPrimary },
    hint: { fontSize: t.typography.sizes.small, color: t.colors.textSecondary, lineHeight: t.layout.lineHeight },
    error: { fontSize: t.typography.sizes.small, color: t.colors.error },
});
