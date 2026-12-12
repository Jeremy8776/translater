package com.translater.speech;

import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

/**
 * Which synthesised utterances may play now. Utterances bound for different output devices play at the
 * same time, because the wearer's headphones and the phone speaker are heard by different people. Two bound
 * for the same device take turns in arrival order, so one speaker never carries two voices at once (with no
 * headphones connected, both conversation directions land on the phone speaker).
 *
 * Pure bookkeeping so it is testable off-device; the caller owns players and threads and must call it from
 * one thread. Invariants: an id is in at most one line; the head of each line is the one playing.
 */
final class PlaybackTurns {
    private final Map<String, ArrayDeque<String>> lines = new HashMap<>();

    /** Join the line for a device; true when this utterance may start playing now. */
    boolean request(String device, String id) {
        ArrayDeque<String> line = lines.get(device);
        if (line == null) { line = new ArrayDeque<>(); lines.put(device, line); }
        line.addLast(id);
        return line.size() == 1;
    }

    /** An utterance finished or was abandoned; returns the id that may now start on its device, or null. */
    String release(String id) {
        Iterator<Map.Entry<String, ArrayDeque<String>>> entries = lines.entrySet().iterator();
        while (entries.hasNext()) {
            ArrayDeque<String> line = entries.next().getValue();
            boolean playing = id.equals(line.peekFirst());
            if (!line.remove(id)) continue;
            if (line.isEmpty()) { entries.remove(); return null; }
            return playing ? line.peekFirst() : null;
        }
        return null;
    }

    /** Forget every line without starting anything, for stop and teardown. */
    void clear() { lines.clear(); }
}
