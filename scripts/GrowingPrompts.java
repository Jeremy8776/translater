package com.translater.translate;

import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;

/**
 * Host tool for scripts/agreement-bench-desktop.py: the app's prompts for each line as it grows, built
 * by TranslationPrompt itself. A line of n characters gives prompts for its first step, 2 * step, ...
 * characters and then the whole line, each with the two whole lines before it as context, which is
 * what ConversationSession sends.
 *
 * Usage: GrowingPrompts <lines.txt> <prompts.tsv> <step>
 * Output rows: line number, prefix characters, line characters, prompt (a literal \n for each newline).
 */
public final class GrowingPrompts {
    private static final int CONTEXT_LINES = 2;

    public static void main(String[] args) throws Exception {
        List<String> lines = new ArrayList<>();
        for (String line : Files.readAllLines(Paths.get(args[0]), StandardCharsets.UTF_8)) {
            String text = line.replace("﻿", "").trim();
            if (!text.isEmpty()) lines.add(text);
        }
        int step = Integer.parseInt(args[2]);
        try (PrintStream out = new PrintStream(Files.newOutputStream(Paths.get(args[1])), false, "UTF-8")) {
            for (int index = 0; index < lines.size(); index++) {
                String line = lines.get(index);
                String context = String.join("\n", lines.subList(Math.max(0, index - CONTEXT_LINES), index));
                int length = line.codePointCount(0, line.length());
                for (int size = step; size < length + step; size += step) {
                    int cut = Math.min(size, length);
                    String prefix = line.substring(0, line.offsetByCodePoints(0, cut));
                    String prompt = TranslationPrompt.build(prefix, "ZH", "EN", context).replace("\r", "").replace("\n", "\\n");
                    out.print((index + 1) + "\t" + cut + "\t" + length + "\t" + prompt + "\n");
                }
            }
        }
    }
}
