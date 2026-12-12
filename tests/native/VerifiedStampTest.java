package com.translater.recognition;

/** A start may skip hashing only while every checked file is exactly as it was when it passed. */
public final class VerifiedStampTest {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    private static VerifiedStamp pack(String id, long bytes, long modified, String hash) {
        return new VerifiedStamp(id).add("encoder.onnx", bytes, modified, hash).add("tokens.txt", 10, 5, "bb");
    }

    public static void main(String[] args) {
        String stored = pack("zipformer-1", 100, 1000, "aa").value();
        check(stored.matches("[0-9a-f]{64}"), "the stamp is a fixed-length digest: " + stored);
        check(pack("zipformer-1", 100, 1000, "aa").matches(stored), "unchanged files match, so hashing is skipped");
        check(!pack("zipformer-1", 100, 2000, "aa").matches(stored), "a rewritten file is hashed again");
        check(!pack("zipformer-1", 101, 1000, "aa").matches(stored), "a file of another size is hashed again");
        check(!pack("zipformer-1", 100, 1000, "cc").matches(stored), "a new pinned hash is checked again");
        check(!pack("zipformer-2", 100, 1000, "aa").matches(stored), "another pack is hashed again");
        check(!new VerifiedStamp("zipformer-1").add("tokens.txt", 10, 5, "bb").add("encoder.onnx", 100, 1000, "aa").matches(stored), "order is part of what was checked");
        check(!pack("zipformer-1", 100, 1000, "aa").matches(""), "nothing stored means the first start hashes");
        check(!pack("zipformer-1", 100, 1000, "aa").matches(null), "a missing stamp means the first start hashes");
    }
}
