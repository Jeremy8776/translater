package com.translater.recognition;

import java.io.Closeable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.RandomAccessFile;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * The app's own log lines, kept in one text file a day until someone copies them off the phone.
 *
 * Android's log holds a few hours at most, so a trip's evidence would be gone the same evening. This
 * appends the lines KeptLogModule reads from it. Lines carry epoch time ("1797952777.718 pid tid I
 * Tag: text"), which stays in order across time zones; only the file's name uses the local date.
 *
 * Invariants:
 * - Nothing here deletes or shortens a file. There is no expiry.
 * - Every line reaches the file before the next is read, so a killed app loses none it had written.
 * - After a gap (app killed, reader ended) lines resume after the last one kept, without repeats.
 *   Lines kept once a stream has resumed are not compared again: Android writes several in one millisecond.
 * - Notes start with "#" and have no epoch time, so a note never moves the point to resume from.
 */
final class KeptLogFile implements Closeable {
    private static final int TAIL = 64 * 1024;
    private final File directory;
    private Writer writer;
    private String day = "";
    private long last;
    private boolean resuming;

    KeptLogFile(File directory) throws IOException {
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Log directory unavailable");
        this.directory = directory;
        last = lastKept(directory);
    }

    /** Epoch milliseconds of the newest line kept, or -1. */
    long last() { return last; }

    /** Call before each new stream. Returns where it should start as logcat's -T wants it, or null for everything it has. */
    String resume(long now) {
        // A clock that was once wrong and ahead must not hold back every line until it is caught up.
        if (last > now) last = -1;
        resuming = last >= 0;
        return last < 0 ? null : String.format(Locale.ROOT, "%d.%03d", last / 1000, last % 1000);
    }

    /** Keep one line of the stream. Anything without a time, such as logcat's own banners, is dropped. */
    void offer(String line) throws IOException {
        long at = stamp(line);
        if (at < 0 || (resuming && at <= last)) return;
        resuming = false;
        write(at, line.trim());
        last = Math.max(last, at);
    }

    /** A line of our own, such as why the app last ended. */
    void note(long now, String text) throws IOException {
        write(now, "# " + new SimpleDateFormat("yyyy-MM-dd HH:mm:ss Z", Locale.ROOT).format(new Date(now)) + " " + text.replace('\n', ' '));
    }

    private void write(long at, String line) throws IOException {
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date(at));
        if (writer == null || !today.equals(day)) {
            close();
            writer = new OutputStreamWriter(new FileOutputStream(new File(directory, "log-" + today + ".txt"), true), StandardCharsets.UTF_8);
            day = today;
        }
        writer.write(line + "\n");
        writer.flush();
    }

    @Override public void close() {
        Writer open = writer;
        writer = null;
        if (open != null) try { open.close(); } catch (IOException ignored) { }
    }

    /** Epoch milliseconds at the start of a line, or -1 when it has none. */
    static long stamp(String line) {
        String text = line.trim();
        int dot = text.indexOf('.'), space = text.indexOf(' ');
        if (dot < 1 || space != dot + 4) return -1;
        try { return Long.parseLong(text.substring(0, dot)) * 1000 + Long.parseLong(text.substring(dot + 1, space)); }
        catch (NumberFormatException error) { return -1; }
    }

    private static long lastKept(File directory) throws IOException {
        long newest = -1;
        File[] files = directory.listFiles((parent, name) -> name.startsWith("log-") && name.endsWith(".txt"));
        if (files == null) return newest;
        // Every day's end is read, not the newest name's: flying west repeats a date.
        for (File file : files) {
            try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
                byte[] tail = new byte[(int) Math.min(TAIL, input.length())];
                input.seek(input.length() - tail.length);
                input.readFully(tail);
                for (String line : new String(tail, StandardCharsets.UTF_8).split("\n")) newest = Math.max(newest, stamp(line));
            }
        }
        return newest;
    }
}
