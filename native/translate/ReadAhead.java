package com.translater.translate;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;

/**
 * Reads a model file from start to end on its own thread while the model loads, so its pages are in memory before the
 * loader asks for them. llama.cpp maps the file and converts it a page at a time; from cold storage on the S24 that took
 * 3.4 to 4.0 s, and 2.2 to 2.3 s with one thread reading ahead (30/12/2026). Four threads were no better. Converting the
 * weights on several threads was tried instead and was slower: 4.5 s against 1.9 s with the file already in memory.
 *
 * Only ever a hint: a file that cannot be read is the loader's to report. close() stops it, as reading on is no use then.
 */
final class ReadAhead implements AutoCloseable {
    private static final int CHUNK = 4 << 20;

    private volatile boolean stopped;
    private volatile long read;
    private final Thread thread;

    ReadAhead(File file) {
        thread = new Thread(() -> run(file), "TranslaterReadAhead");
        thread.setDaemon(true);
        thread.start();
    }

    private void run(File file) {
        byte[] buffer = new byte[CHUNK];
        try (FileInputStream input = new FileInputStream(file)) {
            int size;
            while (!stopped && (size = input.read(buffer)) != -1) read += size;
        } catch (IOException unreadable) { /* The load itself says what is wrong. */ }
    }

    /** Bytes read so far. */
    long read() { return read; }

    void await() throws InterruptedException { thread.join(); }

    @Override public void close() { stopped = true; }
}
