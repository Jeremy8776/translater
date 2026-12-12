import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import { ensureMicrophonePermission } from './permissionService';

export interface AudioInput { id: number; type: number; name: string; sampleRates?: number[]; channelCounts?: number[]; }
export interface AudioInventory { inputs: AudioInput[]; unprocessed: boolean; outputs?: AudioInput[]; echoCancelerAvailable?: boolean; }
export interface AudioProbeFormat { sampleRate: number; channels: number; }
export const AUDIO_PROBE_FORMATS: AudioProbeFormat[] = [
    { sampleRate: 16000, channels: 1 }, { sampleRate: 32000, channels: 1 },
    { sampleRate: 32000, channels: 2 }, { sampleRate: 48000, channels: 2 },
];
export interface AudioMeasurement {
    db: number; clipping: number; seconds: number; frames: number; sampleRate: number; channels: number;
    route: AudioInput | null; routeMatched: boolean; mappingAvailable: boolean;
    /** Whether echo cancellation engaged on this capture, not merely that the device offers it. */
    echoCancellerEnabled?: boolean;
    microphones: { name: string; mapping: string[] }[];
    channelLevels?: number[]; channelCorrelation?: number | null;
    requestedRate?: number; requestedChannels?: number;
}

/** Advertised formats are candidates, not a promise that an active route will honour them. */
export function advertisedFormats(input: AudioInput): string {
    const rates = input.sampleRates?.length ? input.sampleRates.map(rate => `${rate / 1000} kHz`).join(', ') : 'rates unspecified';
    const channels = input.channelCounts?.length ? input.channelCounts.join(', ') + ' channels' : 'channels unspecified';
    return rates + ' · ' + channels;
}

/** Keep the experimental capture probe switchable independently of translation. */
export const AUDIO_PROBE_ENABLED = true;

/** Name Android endpoint categories so two inputs with the same product name remain distinguishable. */
export function inputLabel(input: AudioInput): string {
    const kinds: Record<number, string> = { 15: 'Phone microphone', 7: 'Bluetooth call microphone', 26: 'Bluetooth LE microphone', 3: 'Wired headset', 11: 'USB microphone', 22: 'USB headset' };
    return (kinds[input.type] || 'Audio input') + ' · ' + input.name;
}

/** Own permission and event lifetime; a cancelled permission dialog must never start recording later. */
export class AudioProbeService {
    private generation = 0;
    private subscriptions: { remove: () => void }[] = [];
    static available(): boolean { return AUDIO_PROBE_ENABLED && Platform.OS === 'android' && !!NativeModules.TranslatorAudioProbe?.start; }
    static supportsFormats(): boolean { return typeof NativeModules.TranslatorAudioProbe?.startFormat === 'function'; }

    /** Inventory contains endpoints and capabilities, never audio or stable device identifiers. */
    async inventory(): Promise<AudioInventory> {
        if (!AudioProbeService.available()) throw new Error('Microphone testing requires the updated Android build.');
        return NativeModules.TranslatorAudioProbe.inventory();
    }

    /** Live metrics contain levels and routes only. Native capture has a thirty-second upper bound. */
    async start(deviceId: number, processing: string, onLevel: (value: AudioMeasurement) => void, onEnd: (error?: string) => void, format: AudioProbeFormat = AUDIO_PROBE_FORMATS[0]): Promise<boolean> {
        const stopping = this.stop();
        const generation = this.generation;
        await stopping;
        if (generation !== this.generation) return false;
        if (!AudioProbeService.available()) throw new Error('Microphone testing requires the updated Android build.');
        if (!AUDIO_PROBE_FORMATS.some(item => item.sampleRate === format.sampleRate && item.channels === format.channels)) throw new Error('Choose one of the supported test formats.');
        if (!AudioProbeService.supportsFormats() && (format.sampleRate !== 16000 || format.channels !== 1)) throw new Error('Install the updated Android build to test stereo and other sample rates.');
        const granted = await ensureMicrophonePermission();
        if (generation !== this.generation) return false;
        if (!granted) throw new Error('Allow microphone access to test audio capture.');
        const bridge = NativeModules.TranslatorAudioProbe;
        const events = new NativeEventEmitter(bridge);
        this.subscriptions = [
            events.addListener('audioProbeLevel', value => { if (generation === this.generation) onLevel(value); }),
            events.addListener('audioProbeStopped', () => { if (generation === this.generation) { void this.stop(); onEnd(); } }),
            events.addListener('audioProbeError', value => { if (generation === this.generation) { void this.stop(); onEnd(value.error); } }),
        ];
        try {
            if (AudioProbeService.supportsFormats()) await bridge.startFormat(deviceId, processing, format.sampleRate, format.channels);
            else await bridge.start(deviceId, processing);
            return generation === this.generation;
        }
        catch (error) { if (generation === this.generation) await this.stop(); throw error; }
    }

    /** Remove listeners first to prevent stale native events updating a closed panel. */
    async stop(): Promise<void> {
        this.generation++;
        this.subscriptions.forEach(subscription => subscription.remove());
        this.subscriptions = [];
        if (AudioProbeService.available()) await NativeModules.TranslatorAudioProbe.stop();
    }
}
