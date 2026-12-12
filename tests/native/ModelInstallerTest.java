package com.translater.recognition;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Fake downloads: nothing may sit under a final model name unless it is exactly the pinned file. */
public final class ModelInstallerTest {
    private static final class FakeSource implements ModelInstaller.Source {
        final Map<String, byte[]> bodies = new HashMap<>();
        boolean honourRange = true;
        int dropAfter = -1;
        int opens = 0;
        long lastOffset = -1;

        @Override public ModelInstaller.Download open(String name, long offset) {
            opens++;
            lastOffset = offset;
            byte[] body = bodies.get(name);
            long start = honourRange ? offset : 0;
            byte[] slice = Arrays.copyOfRange(body, (int) start, body.length);
            InputStream stream = new ByteArrayInputStream(slice);
            if (dropAfter >= 0) {
                final int limit = dropAfter;
                stream = new InputStream() {
                    int read = 0;
                    final InputStream inner = new ByteArrayInputStream(slice);
                    @Override public int read() throws IOException {
                        if (read >= limit) throw new IOException("connection reset");
                        read++;
                        return inner.read();
                    }
                };
            }
            return new ModelInstaller.Download(stream, start);
        }
    }

    private static byte[] data(int size, int seed) {
        byte[] value = new byte[size];
        for (int index = 0; index < size; index++) value[index] = (byte) (index * 31 + seed);
        return value;
    }

    private static String sha(byte[] value) throws Exception {
        return ModelInstaller.hex(MessageDigest.getInstance("SHA-256").digest(value));
    }

    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    private static String code(ThrowingRunnable action) {
        try { action.run(); } catch (IllegalStateException error) { return error.getMessage(); } catch (IOException error) { return "IO"; } catch (Exception error) { return "OTHER"; }
        return "OK";
    }

    private interface ThrowingRunnable { void run() throws Exception; }

    private static void wipe(File root) throws IOException {
        if (!root.exists()) return;
        try (java.util.stream.Stream<java.nio.file.Path> paths = Files.walk(root.toPath())) {
            paths.sorted(Comparator.reverseOrder()).forEach(path -> path.toFile().delete());
        }
    }

    public static void main(String[] args) throws Exception {
        File root = Files.createTempDirectory("translater-models-").toFile();
        try {
            byte[] encoder = data(200_000, 7);
            byte[] tokens = data(3_000, 3);
            List<ModelInstaller.Entry> entries = Arrays.asList(
                new ModelInstaller.Entry("encoder.onnx", encoder.length, sha(encoder)),
                new ModelInstaller.Entry("tokens.txt", tokens.length, sha(tokens)));
            File model = new File(root, "model");
            FakeSource source = new FakeSource();
            source.bodies.put("encoder.onnx", encoder);
            source.bodies.put("tokens.txt", tokens);

            // Fresh install reaches the total and leaves no partial files.
            long[] last = { -1 };
            ModelInstaller.install(model, entries, source, () -> false, (done, total) -> {
                check(done <= total, "progress beyond total");
                last[0] = done;
            });
            check(last[0] == encoder.length + tokens.length, "progress did not complete");
            check(Arrays.equals(Files.readAllBytes(new File(model, "encoder.onnx").toPath()), encoder), "encoder mismatch");
            check(!new File(model, ".encoder.onnx.part").exists(), "part left behind");

            // A verified install is not downloaded again.
            source.opens = 0;
            ModelInstaller.install(model, entries, source, () -> false, (done, total) -> { });
            check(source.opens == 0, "valid files were downloaded again");

            // A same-size tampered final file is replaced, not trusted by its size.
            byte[] tampered = encoder.clone();
            tampered[10] ^= 1;
            Files.write(new File(model, "encoder.onnx").toPath(), tampered);
            ModelInstaller.install(model, entries, source, () -> false, (done, total) -> { });
            check(source.opens == 1, "tampered file was not replaced");
            check(Arrays.equals(Files.readAllBytes(new File(model, "encoder.onnx").toPath()), encoder), "tampered file survived");

            // A wrong body of the right size is rejected and removed.
            wipe(model);
            source.bodies.put("encoder.onnx", tampered);
            check(code(() -> ModelInstaller.install(model, entries, source, () -> false, (d, t) -> { })).equals("CORRUPT"), "corrupt body accepted");
            check(!new File(model, "encoder.onnx").exists() && !new File(model, ".encoder.onnx.part").exists(), "corrupt body kept");

            // An oversized body is rejected and removed.
            source.bodies.put("encoder.onnx", data(encoder.length + 5, 7));
            check(code(() -> ModelInstaller.install(model, entries, source, () -> false, (d, t) -> { })).equals("CORRUPT"), "oversize body accepted");
            check(!new File(model, ".encoder.onnx.part").exists(), "oversize part kept");

            // A dropped connection keeps the part; a retry resumes from its length and verifies the whole file.
            source.bodies.put("encoder.onnx", encoder);
            source.dropAfter = 70_000;
            check(code(() -> ModelInstaller.install(model, entries, source, () -> false, (d, t) -> { })).equals("IO"), "drop not reported as network");
            long partial = new File(model, ".encoder.onnx.part").length();
            check(partial > 0 && !new File(model, "encoder.onnx").exists(), "drop lost the part or exposed the file");
            source.dropAfter = -1;
            ModelInstaller.install(model, entries, source, () -> false, (d, t) -> { });
            check(Arrays.equals(Files.readAllBytes(new File(model, "encoder.onnx").toPath()), encoder), "resumed file mismatch");

            // A server that ignores the range restarts from zero and still installs correctly.
            wipe(model);
            source.dropAfter = 50_000;
            code(() -> ModelInstaller.install(model, entries, source, () -> false, (d, t) -> { }));
            source.dropAfter = -1;
            source.honourRange = false;
            ModelInstaller.install(model, entries, source, () -> false, (d, t) -> { });
            check(Arrays.equals(Files.readAllBytes(new File(model, "encoder.onnx").toPath()), encoder), "restart mismatch");
            source.honourRange = true;

            // A body that ends early without an error is incomplete, not corrupt.
            wipe(model);
            source.bodies.put("tokens.txt", Arrays.copyOf(tokens, 1_000));
            check(code(() -> ModelInstaller.install(model, entries, source, () -> false, (d, t) -> { })).equals("IO"), "short body accepted");
            check(!new File(model, "tokens.txt").exists(), "short body exposed");
            source.bodies.put("tokens.txt", tokens);

            // Cancellation never exposes a final file.
            wipe(model);
            check(code(() -> ModelInstaller.install(model, entries, source, () -> true, (d, t) -> { })).equals("CANCELLED"), "cancel ignored");
            check(!new File(model, "encoder.onnx").exists(), "cancelled file exposed");

            // Manifest names cannot escape the model directory, and nothing is fetched for them.
            source.opens = 0;
            List<ModelInstaller.Entry> escape = Arrays.asList(new ModelInstaller.Entry("../escape.onnx", 4, sha(new byte[4])));
            check(code(() -> ModelInstaller.install(model, escape, source, () -> false, (d, t) -> { })).equals("MANIFEST"), "traversal accepted");
            check(source.opens == 0, "traversal fetched");
        } finally { wipe(root); }
    }
}
