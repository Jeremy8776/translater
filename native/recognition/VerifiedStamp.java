package com.translater.recognition;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * Remembers that a model pack passed its SHA-256 check, so a session start need not hash it again.
 *
 * Every start used to hash the whole streaming pack (198 MB) before loading anything. The stamp is
 * a digest of what was checked: the pack id and, per file, its name, size, modification time and
 * the pinned hash. A start whose files still produce the stored stamp skips the hashing; anything
 * else (a replaced file, a new manifest, a first run) hashes in full and stores a new stamp.
 *
 * shortcut: a file changed in place without its size or modification time changing is not noticed
 * until the Local speech test, which always hashes. The sentence packs have always been checked by
 * size alone at start. Upgrade to a periodic full check if a damaged model is ever seen in the field.
 */
final class VerifiedStamp {
    private final StringBuilder record = new StringBuilder();

    VerifiedStamp(String packId) { record.append(packId).append('\n'); }

    VerifiedStamp add(String name, long bytes, long modifiedMs, String sha256) {
        record.append(name).append('|').append(bytes).append('|').append(modifiedMs).append('|').append(sha256).append('\n');
        return this;
    }

    /** Fixed length, so the stored value stays small whatever the pack holds. */
    String value() {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(record.toString().getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (byte item : digest) hex.append(String.format(java.util.Locale.ROOT, "%02x", item & 255));
            return hex.toString();
        } catch (java.security.NoSuchAlgorithmException error) { throw new IllegalStateException(error); }
    }

    /** An empty or missing stored stamp never matches: the first start always hashes. */
    boolean matches(String stored) { return stored != null && !stored.isEmpty() && stored.equals(value()); }
}
