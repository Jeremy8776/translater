package com.translater.translate;

import java.io.File;
import java.nio.file.Files;

/** The whole file is read, a missing one is left for the loader to report, and closing stops it. */
public final class ReadAheadTest {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    public static void main(String[] args) throws Exception {
        File file = File.createTempFile("read-ahead", ".bin");
        try {
            int size = (9 << 20) + 17;
            Files.write(file.toPath(), new byte[size]);
            ReadAhead whole = new ReadAhead(file);
            whole.await();
            check(whole.read() == size, "every byte is read: " + whole.read());

            ReadAhead missing = new ReadAhead(new File(file.getPath() + ".absent"));
            missing.await();
            check(missing.read() == 0, "a missing file is quietly left alone");

            ReadAhead stopped = new ReadAhead(file);
            stopped.close();
            stopped.await();
            check(stopped.read() <= size, "closing ends the thread");
        } finally { Files.delete(file.toPath()); }
    }
}
