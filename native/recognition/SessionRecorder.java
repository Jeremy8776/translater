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
 * Writes a 16 kHz 16-bit stereo WAV where channel 0 is the microphone before InputGain and
 * channel 1 is the signal the recognizer decoded, plus a tab-separated events file with
 * audio-time stamps for levels and recognizer results. Files stay in the app's external files
 * directory until pulled and deleted over adb; nothing is uploaded.
 *
 * Invariants: recording can never stop recognition, so write failures only end recording; the
 * WAV header is rewritten on close so a normal stop yields a valid file; MAX_SAMPLES caps size.
 */
public final class SessionRecorder implements Closeable {
    static final int RATE = 16000;
    static final long MAX_SAMPLES = RATE * 60L * 30;

    private final RandomAccessFile wav;
    private final Writer events;
    private long samples = 0;
    private boolean failed = false;

    public SessionRecorder(File directory, String name) throws IOException {
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Recording directory unavailable");
        wav = new RandomAccessFile(new File(directory, name + ".wav"), "rw");
        wav.setLength(0);
        wav.write(header(0));
        events = new OutputStreamWriter(new FileOutputStream(new File(directory, name + ".events.tsv")), StandardCharsets.UTF_8);
        events.write("ms\ttype\tvalue\n");
    }

    /** Append one capture frame: raw microphone and the processed signal given to the recognizer. */
    public void frame(float[] raw, float[] processed, int count) {
        if (failed || atCap(samples) || count <= 0) return;
        int frames = (int) Math.min(count, MAX_SAMPLES - samples);
        ByteBuffer buffer = ByteBuffer.allocate(frames * 4).order(ByteOrder.LITTLE_ENDIAN);
        for (int index = 0; index < frames; index++) {
            buffer.putShort(pcm16(raw[index]));
            buffer.putShort(pcm16(processed[index]));
        }
        try { wav.write(buffer.array()); samples += frames; } catch (IOException error) { failed = true; }
    }

    /** The recording in progress, so playback can mark what the phone said and when. */
    private static volatile SessionRecorder active;

    public static SessionRecorder active() { return active; }

    public static void setActive(SessionRecorder recorder) { active = recorder; }

    public static void clearActive(SessionRecorder recorder) { if (active == recorder) active = null; }

    /** Record a result or level line at the current audio time; tabs and newlines are flattened. Capture and playback both write. */
    public synchronized void event(String type, String value) {
        if (failed) return;
        try { events.write(milliseconds() + "\t" + type + "\t" + value.replace('\t', ' ').replace('\n', ' ') + "\n"); }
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
        try { wav.seek(0); wav.write(header(samples)); } catch (IOException ignored) { }
        try { wav.close(); } catch (IOException ignored) { }
        try { events.close(); } catch (IOException ignored) { }
    }

    private static short pcm16(float value) {
        return (short) Math.max(-32768, Math.min(32767, Math.round(value * 32768f)));
    }

    static byte[] header(long frames) {
        long data = frames * 4;
        ByteBuffer buffer = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        buffer.put("RIFF".getBytes(StandardCharsets.US_ASCII)).putInt((int) (36 + data)).put("WAVE".getBytes(StandardCharsets.US_ASCII));
        buffer.put("fmt ".getBytes(StandardCharsets.US_ASCII)).putInt(16).putShort((short) 1).putShort((short) 2);
        buffer.putInt(RATE).putInt(RATE * 4).putShort((short) 4).putShort((short) 16);
        buffer.put("data".getBytes(StandardCharsets.US_ASCII)).putInt((int) data);
        return buffer.array();
    }
}
