package com.translater.recognition;

import java.io.Closeable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.RandomAccessFile;
import java.io.Writer;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;

/**
 * Opt-in local recording for the replay bench: exactly what recognition received.
 *
 * Writes a 16 kHz 16-bit 4-channel WAV: 0 is the microphone before InputGain, 1 is the signal the
 * recognizer decoded, 2 is the second microphone when capture is stereo (silence otherwise), or the
 * headphones' microphone while a reply is heard through it, and 3 is the app's own playback at the time it sounded (ReferenceTrack). Channels 0 and 1 kept their places
 * from the older stereo files, so the replay scripts read both formats. A tab-separated events file
 * carries audio-time stamps for levels and recognizer results. Files stay in the app's external files
 * directory until pulled and deleted over adb; nothing is uploaded and nothing expires.
 *
 * Invariants: recording can never stop recognition, so write failures only end recording; the
 * WAV header is rewritten every HEADER_EVERY and on close, and each event reaches the file at once, so a
 * killed app loses at most those seconds (swiping it away used to cut the events short, once to nothing);
 * MAX_SAMPLES caps size. Without sound (storage low, see hasRoom) the events are kept alone, still on audio time.
 */
public final class SessionRecorder implements Closeable {
    static final int RATE = 16000;
    static final int CHANNELS = 4;
    static final long MAX_SAMPLES = RATE * 60L * 30;
    static final long HEADER_EVERY = RATE * 10L;
    /** Bytes left free for the rest of the phone: photos and Android itself matter more than another recording. */
    static final long RESERVE = 5_000_000_000L;

    private final RandomAccessFile wav;
    private final Writer events;
    private long samples = 0, headed = 0;
    private boolean failed = false;

    public SessionRecorder(File directory, String name) throws IOException { this(directory, name, true); }

    public SessionRecorder(File directory, String name, boolean sound) throws IOException {
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Recording directory unavailable");
        wav = sound ? new RandomAccessFile(new File(directory, name + ".wav"), "rw") : null;
        if (wav != null) { wav.setLength(0); wav.write(header(0)); }
        events = new OutputStreamWriter(new FileOutputStream(new File(directory, name + ".events.tsv")), StandardCharsets.UTF_8);
        events.write("ms\ttype\tvalue\n");
    }

    /**
     * Append one capture frame: raw microphone, the processed signal given to the recognizer, the second
     * microphone and the playback reference. second and reference may be null, which writes silence.
     */
    public void frame(float[] raw, float[] processed, float[] second, float[] reference, int count) {
        if (failed || atCap(samples) || count <= 0) return;
        int frames = (int) Math.min(count, MAX_SAMPLES - samples);
        if (wav == null) { samples += frames; return; }
        ByteBuffer buffer = ByteBuffer.allocate(frames * CHANNELS * 2).order(ByteOrder.LITTLE_ENDIAN);
        for (int index = 0; index < frames; index++) {
            buffer.putShort(pcm16(raw[index]));
            buffer.putShort(pcm16(processed[index]));
            buffer.putShort(second == null ? 0 : pcm16(second[index]));
            buffer.putShort(reference == null ? 0 : pcm16(reference[index]));
        }
        try {
            wav.write(buffer.array());
            samples += frames;
            if (samples - headed >= HEADER_EVERY) { head(); wav.seek(wav.length()); headed = samples; }
        } catch (IOException error) { failed = true; }
    }

    private void head() throws IOException { wav.seek(0); wav.write(header(samples)); }

    /** Whether another half hour of sound fits and still leaves the phone its reserve. */
    static boolean hasRoom(long usable) { return usable - MAX_SAMPLES * CHANNELS * 2 >= RESERVE; }

    /** Seconds of sound in this many bytes of recording. */
    static double seconds(long bytes) { return bytes / (double) (RATE * CHANNELS * 2); }

    /** The recording in progress, so playback can mark what the phone said and when. */
    private static volatile SessionRecorder active;

    public static SessionRecorder active() { return active; }

    public static void setActive(SessionRecorder recorder) { active = recorder; }

    public static void clearActive(SessionRecorder recorder) { if (active == recorder) active = null; }

    /** Record a result or level line at the current audio time; tabs and newlines are flattened. Capture and playback both write. */
    public synchronized void event(String type, String value) {
        if (failed) return;
        try { events.write(milliseconds() + "\t" + type + "\t" + value.replace('\t', ' ').replace('\n', ' ') + "\n"); events.flush(); }
        catch (IOException error) { failed = true; }
    }

    public long milliseconds() { return samples * 1000 / RATE; }

    /**
     * The size cap has been reached, so a long session can roll to a fresh file. A write failure
     * is deliberately not full: that tape stops recording rather than churning out replacements.
     */
    public boolean full() { return atCap(samples); }

    /** The cap decision alone, so its boundary can be checked without writing half an hour of audio. */
    static boolean atCap(long written) { return written >= MAX_SAMPLES; }

    @Override public void close() {
        if (wav != null) {
            try { head(); } catch (IOException ignored) { }
            try { wav.close(); } catch (IOException ignored) { }
        }
        try { events.close(); } catch (IOException ignored) { }
    }

    private static short pcm16(float value) {
        return (short) Math.max(-32768, Math.min(32767, Math.round(value * 32768f)));
    }

    static byte[] header(long frames) {
        long data = frames * CHANNELS * 2;
        ByteBuffer buffer = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        buffer.put("RIFF".getBytes(StandardCharsets.US_ASCII)).putInt((int) (36 + data)).put("WAVE".getBytes(StandardCharsets.US_ASCII));
        buffer.put("fmt ".getBytes(StandardCharsets.US_ASCII)).putInt(16).putShort((short) 1).putShort((short) CHANNELS);
        buffer.putInt(RATE).putInt(RATE * CHANNELS * 2).putShort((short) (CHANNELS * 2)).putShort((short) 16);
        buffer.put("data".getBytes(StandardCharsets.US_ASCII)).putInt((int) data);
        return buffer.array();
    }
}
