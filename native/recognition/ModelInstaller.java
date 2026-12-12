package com.translater.recognition;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.List;
import java.util.Locale;
import java.util.function.BooleanSupplier;

/**
 * Installs the pinned recognition files into app storage without adb or run-as, so a clean
 * release install can be prepared before travel.
 *
 * Invariants: a file appears under its final name only after its size and SHA-256 match the
 * manifest. Partial downloads live beside it as ".name.part" and resume by byte offset. A
 * download that is complete but wrong is deleted so a retry starts clean. Android and HTTP stay
 * outside this class so the host test exercises the exact logic shipped in the APK.
 *
 * Failures are IllegalStateException with a code (MANIFEST, STORAGE, CORRUPT, CANCELLED) or an
 * IOException from the network source, which callers report as a resumable network failure.
 */
public final class ModelInstaller {
    private static final long SPACE_MARGIN = 50L * 1024 * 1024;

    private ModelInstaller() { }

    public static final class Entry {
        final String name;
        final long bytes;
        final String sha256;
        public Entry(String name, long bytes, String sha256) { this.name = name; this.bytes = bytes; this.sha256 = sha256; }
    }

    /** An opened body. A server may ignore a range request, so the honoured offset is explicit. */
    public static final class Download {
        final InputStream stream;
        final long offset;
        public Download(InputStream stream, long offset) { this.stream = stream; this.offset = offset; }
    }

    public interface Source { Download open(String name, long offset) throws IOException; }
    public interface Progress { void update(long done, long total); }

    public static void install(File root, List<Entry> entries, Source source, BooleanSupplier cancelled, Progress progress) throws Exception {
        long total = 0;
        for (Entry entry : entries) {
            if (!entry.name.matches("[A-Za-z0-9][A-Za-z0-9._-]*") || entry.name.contains("..") || entry.bytes <= 0
                    || !entry.sha256.matches("[0-9a-f]{64}")) {
                throw new IllegalStateException("MANIFEST");
            }
            total += entry.bytes;
        }
        if (!root.isDirectory() && !root.mkdirs()) throw new IllegalStateException("STORAGE");

        boolean[] valid = new boolean[entries.size()];
        long done = 0;
        long needed = 0;
        for (int index = 0; index < entries.size(); index++) {
            Entry entry = entries.get(index);
            File target = new File(root, entry.name);
            valid[index] = target.isFile() && target.length() == entry.bytes && hash(target, entry.bytes, cancelled).equals(entry.sha256);
            if (valid[index]) { done += entry.bytes; continue; }
            File part = partFile(root, entry);
            needed += entry.bytes - (part.isFile() ? Math.min(part.length(), entry.bytes) : 0);
        }
        progress.update(done, total);
        if (root.getUsableSpace() < needed + SPACE_MARGIN) throw new IllegalStateException("STORAGE");

        for (int index = 0; index < entries.size(); index++) {
            if (valid[index]) continue;
            Entry entry = entries.get(index);
            fetch(root, entry, source, cancelled, progress, done, total);
            done += entry.bytes;
            progress.update(done, total);
        }
    }

    /** One file: resume or restart the part, verify it whole, then rename into place. */
    private static void fetch(File root, Entry entry, Source source, BooleanSupplier cancelled, Progress progress, long done, long total) throws Exception {
        File target = new File(root, entry.name);
        File part = partFile(root, entry);
        if (target.exists() && !target.delete()) throw new IllegalStateException("STORAGE");
        long have = part.isFile() ? part.length() : 0;
        if (have >= entry.bytes) { part.delete(); have = 0; }
        if (cancelled.getAsBoolean()) throw new IllegalStateException("CANCELLED");

        Download download = source.open(entry.name, have);
        long written;
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (InputStream input = download.stream) {
            if (download.offset != 0 && download.offset != have) throw new IOException("Unexpected resume offset");
            if (download.offset > 0) prefix(part, download.offset, sha);
            written = download.offset;
            try (OutputStream output = new FileOutputStream(part, download.offset > 0)) {
                byte[] buffer = new byte[65536];
                int size;
                while ((size = input.read(buffer)) != -1) {
                    if (cancelled.getAsBoolean()) throw new IllegalStateException("CANCELLED");
                    written += size;
                    if (written > entry.bytes) break;
                    try { output.write(buffer, 0, size); }
                    catch (IOException full) { throw new IllegalStateException("STORAGE"); }
                    sha.update(buffer, 0, size);
                    progress.update(done + written, total);
                }
            }
        }
        if (written > entry.bytes) { part.delete(); throw new IllegalStateException("CORRUPT"); }
        // A body that ended early is a dropped connection: keep the part so a retry resumes.
        if (written < entry.bytes) throw new IOException("Download ended early");
        if (!hex(sha.digest()).equals(entry.sha256)) { part.delete(); throw new IllegalStateException("CORRUPT"); }
        if (!part.renameTo(target)) throw new IllegalStateException("STORAGE");
    }

    private static File partFile(File root, Entry entry) { return new File(root, "." + entry.name + ".part"); }

    /** Seed the digest with bytes already on disk so a resumed file is still checked end to end. */
    private static void prefix(File part, long length, MessageDigest sha) throws IOException {
        try (FileInputStream input = new FileInputStream(part)) {
            byte[] buffer = new byte[65536];
            long remaining = length;
            while (remaining > 0) {
                int size = input.read(buffer, 0, (int) Math.min(buffer.length, remaining));
                if (size == -1) throw new IOException("Partial file shrank");
                sha.update(buffer, 0, size);
                remaining -= size;
            }
        }
    }

    private static String hash(File file, long length, BooleanSupplier cancelled) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (FileInputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[65536];
            int size;
            while ((size = input.read(buffer)) != -1) {
                if (cancelled.getAsBoolean()) throw new IllegalStateException("CANCELLED");
                sha.update(buffer, 0, size);
            }
        }
        return hex(sha.digest());
    }

    static String hex(byte[] digest) {
        StringBuilder value = new StringBuilder();
        for (byte item : digest) value.append(String.format(Locale.ROOT, "%02x", item & 255));
        return value.toString();
    }
}
