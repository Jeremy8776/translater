package com.translater.recognition;

import java.util.ArrayList;
import java.util.List;

/** Switching modes finds both recognisers loaded, nothing is freed while in use, and nothing is kept when memory is short. */
public final class ModelShelfTest {
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }

    public static void main(String[] args) {
        List<String> freed = new ArrayList<>();
        ModelShelf<String> shelf = new ModelShelf<>(freed::add);
        shelf.put("listen", "fire");
        shelf.put("face", "sense");
        check(shelf.has("listen") && shelf.has("face") && freed.isEmpty(), "both modes' recognisers are kept");
        check("fire".equals(shelf.take("listen")), "the kept one is handed over");
        check(!shelf.has("listen") && shelf.take("listen") == null, "one owner at a time");
        shelf.clear();
        check(freed.equals(List.of("sense")), "only models not in use are freed: " + freed);

        freed.clear();
        shelf.put("listen", "fire");
        shelf.put("listen", "second copy");
        check(freed.equals(List.of("second copy")) && "fire".equals(shelf.take("listen")), "a second copy is freed, not the first");

        freed.clear();
        shelf.put("a", "A"); shelf.put("b", "B"); shelf.put("a", shelf.take("a")); shelf.put("c", "C");
        check(freed.equals(List.of("B")), "past the limit the one used longest ago goes: " + freed);

        long file = 1234L << 20;
        check(ModelShelf.roomFor(file, 3000L << 20), "plenty free keeps the other model");
        check(!ModelShelf.roomFor(file, 2000L << 20), "little free makes room first");
        check(ModelShelf.available("MemTotal:       11350668 kB\nMemFree: 5 kB\nMemAvailable:    1744276 kB\n") == 1744276L * 1024, "available memory is read");
        check(ModelShelf.available("MemTotal: 5 kB\n") == 0 && !ModelShelf.roomFor(1, 0), "unknown memory keeps nothing extra");
    }
}
