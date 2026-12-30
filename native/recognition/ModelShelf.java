package com.translater.recognition;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Consumer;

/**
 * Loaded models nobody is using, kept for whoever wants the same one next. A model is on the shelf or with one owner,
 * never both: take() removes it, put() gives it back. Holds at most LIMIT, dropping the one put back longest ago.
 */
final class ModelShelf<T> {
    /** Listen's recogniser and Face to face's. */
    static final int LIMIT = 2;
    /** Left free for the phone and the rest of the app when deciding whether to hold on to a model not in use. */
    static final long SPARE = 700L << 20;

    private final Map<String, T> models = new LinkedHashMap<>();
    private final Consumer<T> free;

    ModelShelf(Consumer<T> free) { this.free = free; }

    synchronized boolean has(String key) { return models.containsKey(key); }

    /** The model, now the caller's, or null when it is not here. */
    synchronized T take(String key) { return models.remove(key); }

    synchronized void put(String key, T model) {
        // Two owners can each have loaded the same model; one copy is enough.
        if (models.containsKey(key)) { free.accept(model); return; }
        models.put(key, model);
        if (models.size() > LIMIT) free.accept(models.remove(models.keySet().iterator().next()));
    }

    /** Free every model not in use. */
    synchronized void clear() {
        for (T model : models.values()) free.accept(model);
        models.clear();
    }

    /** Whether a model of this file size can be loaded without first freeing the ones not in use. */
    static boolean roomFor(long fileBytes, long availableBytes) {
        // A loaded recogniser takes somewhat more than its file.
        return availableBytes >= fileBytes + fileBytes / 4 + SPARE;
    }

    /** MemAvailable from the text of /proc/meminfo in bytes, or 0 when it is not there, which keeps nothing extra. */
    static long available(String meminfo) {
        for (String line : meminfo.split("\n")) {
            if (!line.startsWith("MemAvailable:")) continue;
            String digits = line.replaceAll("[^0-9]", "");
            return digits.isEmpty() ? 0 : Long.parseLong(digits) * 1024;
        }
        return 0;
    }
}
