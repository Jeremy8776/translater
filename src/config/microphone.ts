/**
 * How Android processes the phone microphone before recognition.
 *
 * call: VOICE_COMMUNICATION, the telephony path. Vendors apply multi-microphone pickup, level
 * control, noise and echo reduction here, which is what polished voice features rely on.
 * speech: VOICE_RECOGNITION, deliberately unprocessed; on the S24 distant speech arrived near -40 dBFS.
 * standard: MIC, the ordinary recording path; processing varies by phone.
 * Measured on the S24, 13 September 2026: call capture returned digital silence (-120 dBFS) outside
 * a phone call; the native recognizer reports sustained digital silence. In an A/B through desktop
 * speakers at 50 cm, echo (unprocessed plus the platform AcousticEchoCanceler) stopped the phone's
 * own spoken translations being recognised and recovered more of the incoming speech.
 * Later the same day the app gained its own reference echo canceller (WebRTC AEC3), which runs for every
 * microphone input. Stacked on the platform canceller it scored 57% error on a fixed-timing trial;
 * alone, on speech input, 37%. The platform canceller varies the echo path the app's canceller must
 * learn, so speech is now the default.
 */
export type MicrophoneProcessing = 'call' | 'speech' | 'echo' | 'standard' | 'stereo' | 'raw-stereo' | 'video-stereo' | 'file';
/**
 * echo is the unprocessed input with the platform AcousticEchoCanceler attached to the session, in
 * addition to the app's canceller.
 * file is a developer input: a WAV pushed to test-input/input.wav replaces the microphone and nothing is spoken aloud.
 * stereo (MIC), raw-stereo (UNPROCESSED) and video-stereo (CAMCORDER) capture two channels for the replay recording; recognition and
 * echo cancelling use the first channel only, so they behave like standard and speech (docs/S24_RECORDING_PLAN.md).
 */
export const MICROPHONE_PROCESSING: MicrophoneProcessing[] = ['speech', 'echo', 'standard', 'call', 'stereo', 'raw-stereo', 'video-stereo', 'file'];
export const DEFAULT_MICROPHONE_PROCESSING: MicrophoneProcessing = 'speech';

export function isMicrophoneProcessing(value: unknown): value is MicrophoneProcessing {
    return typeof value === 'string' && (MICROPHONE_PROCESSING as string[]).includes(value);
}
