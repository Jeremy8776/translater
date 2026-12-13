package com.translater.translate;

import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;

/**
 * Host tool for scripts/context-leak-bench.mjs: the prompts the app would send for a run of Chinese
 * lines, built by TranslationPrompt itself so the bench cannot drift from the app.
 *
 * Usage: ContextPrompts <lines.txt> <prompts.txt> [loops] [contextLines]
 * lines.txt holds one line per row, UTF-8, as the recogniser showed it. For each line two prompts are
 * written, in the form translator_bench reads (a literal \n for each newline): first with the two lines
 * before it as context, which is what ConversationSession sends (CONTEXT_LINES), then with none, which
 * is the app's retry. With loops, the lines repeat and context carries across the join, as it does when
 * the test recording loops. contextLines (default 2, the app's) sets how many earlier lines are given.
 */
public final class ContextPrompts {

    public static void main(String[] args) throws Exception {
        List<String> lines = new ArrayList<>();
        for (String line : Files.readAllLines(Paths.get(args[0]), StandardCharsets.UTF_8)) {
            String text = line.replace("﻿", "").trim();
            if (!text.isEmpty()) lines.add(text);
        }
        int loops = args.length > 2 ? Integer.parseInt(args[2]) : 1;
        int contextLines = args.length > 3 ? Integer.parseInt(args[3]) : 2;
        List<String> said = new ArrayList<>();
        try (PrintStream out = new PrintStream(Files.newOutputStream(Paths.get(args[1])), false, "UTF-8")) {
            for (int loop = 0; loop < loops; loop++) {
                for (String line : lines) {
                    String context = String.join("\n", said.subList(Math.max(0, said.size() - contextLines), said.size()));
                    out.print(escape(TranslationPrompt.build(line, "ZH", "EN", context)) + "\n");
                    out.print(escape(TranslationPrompt.build(line, "ZH", "EN", "")) + "\n");
                    said.add(line);
                }
            }
        }
    }

    private static String escape(String prompt) {
        return prompt.replace("\r", "").replace("\n", "\\n");
    }
}
