package com.translater.translate;

import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Host tool for scripts/translation-checklist.mjs: the first prompt the app would send for each line of
 * the Stage 3 checklist, built by TranslationPrompt itself so the checklist cannot drift from the app.
 *
 * Usage: ChecklistPrompts <lines.tsv> <prompts.txt>
 * lines.tsv has a header, then script, line, from (ZH or EN), to, text. Each line gets the two earlier
 * lines of the same script in the same source language as context, as conversationSession.ts sends
 * (earlierEntries, CONTEXT_LINES). The app's retry without context is not written: it only runs after a
 * leak, and the scorer reports leaks instead. Prompts are written in the form translator_bench reads
 * (a literal \n for each newline), one per row, in the order of lines.tsv.
 */
public final class ChecklistPrompts {
    private static final int CONTEXT_LINES = 2;

    public static void main(String[] args) throws Exception {
        List<String> rows = Files.readAllLines(Paths.get(args[0]), StandardCharsets.UTF_8);
        Map<String, List<String>> said = new HashMap<>();
        try (PrintStream out = new PrintStream(Files.newOutputStream(Paths.get(args[1])), false, "UTF-8")) {
            for (String row : rows.subList(1, rows.size())) {
                if (row.trim().isEmpty()) continue;
                String[] cells = row.split("\t", -1);
                String key = cells[0] + "|" + cells[2];
                List<String> earlier = said.computeIfAbsent(key, ignored -> new ArrayList<>());
                String context = String.join("\n", earlier.subList(Math.max(0, earlier.size() - CONTEXT_LINES), earlier.size()));
                String prompt = TranslationPrompt.build(cells[4], cells[2], cells[3], context);
                if (prompt == null) throw new IllegalArgumentException("no prompt for " + row);
                out.print(prompt.replace("\r", "").replace("\n", "\\n") + "\n");
                earlier.add(cells[4]);
            }
        }
    }
}
