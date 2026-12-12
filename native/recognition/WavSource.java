package com.translater.recognition;

import java.io.Closeable;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;

/**
 * A WAV file standing in for the microphone, so the complete on-phone pipeline can be tested with
 * known speech and without playing sound in the room.
 *
 * Accepts 16 kHz 16-bit PCM, mono or multi-channel; channel 0 is used, which for SessionRecorder
 * files is the raw microphone before gain. Anything else is rejected rather than resampled, so a
 * test never silently measures a different signal. read() returns 0 at the end of the data.
 */
public final class WavSource implements Closeable {
    private final RandomAccessFile file;
    private final int channels;
    private long remainingBytes;

    private WavSource(RandomAccessFile file, int channels, long remainingBytes) {
        this.file = file;
        this.channels = channels;
        this.remainingBytes = remainingBytes;
    }

    public static WavSource open(File path) throws IOException {
        RandomAccessFile file = new RandomAccessFile(path, "r");
        try {
            byte[] riff = new byte[12];
            file.readFully(riff);
            if (!new String(riff, 0, 4, StandardCharsets.US_ASCII).equals("RIFF") || !new String(riff, 8, 4, StandardCharsets.US_ASCII).equals("WAVE")) {
                throw new IOException("UNSUPPORTED_WAV");
            }
            int channels = 0;
            while (file.getFilePointer() + 8 <= file.length()) {
                byte[] head = new byte[8];
                file.readFully(head);
                String id = new String(head, 0, 4, StandardCharsets.US_ASCII);
                long size = ByteBuffer.wrap(head, 4, 4).order(ByteOrder.LITTLE_ENDIAN).getInt() & 0xffffffffL;
                if (id.equals("fmt ")) {
                    byte[] format = new byte[(int) size];
                    file.readFully(format);
                    ByteBuffer fmt = ByteBuffer.wrap(format).order(ByteOrder.LITTLE_ENDIAN);
                    int encoding = fmt.getShort(0) & 0xffff;
                    channels = fmt.getShort(2) & 0xffff;
                    int rate = fmt.getInt(4);
                    int bits = fmt.getShort(14) & 0xffff;
                    if (encoding != 1 || rate != 16000 || bits != 16 || channels < 1) throw new IOException("UNSUPPORTED_WAV");
                } else if (id.equals("data")) {
                    if (channels == 0) throw new IOException("UNSUPPORTED_WAV");
                    return new WavSource(file, channels, Math.min(size, file.length() - file.getFilePointer()));
                } else {
                    file.seek(file.getFilePointer() + size + (size & 1));
                    continue;
                }
                if ((size & 1) == 1) file.seek(file.getFilePointer() + 1);
            }
            throw new IOException("UNSUPPORTED_WAV");
        } catch (IOException error) {
            file.close();
            throw error;
        }
    }

    /** Fill the buffer with channel 0 samples; returns the number of samples, 0 at the end. */
    public int read(short[] buffer) throws IOException {
        int frameBytes = 2 * channels;
        int frames = (int) Math.min(buffer.length, remainingBytes / frameBytes);
        if (frames <= 0) return 0;
        byte[] bytes = new byte[frames * frameBytes];
        file.readFully(bytes);
        remainingBytes -= bytes.length;
        ByteBuffer data = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        for (int index = 0; index < frames; index++) buffer[index] = data.getShort(index * frameBytes);
        return frames;
    }

    @Override public void close() throws IOException { file.close(); }
}
