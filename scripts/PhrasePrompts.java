package com.translater.translate;

import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;

/**
 * Host tool for scripts/phrase-bench-desktop.py: English lines cut into phrases at the recogniser's commas
 * and sentence marks, each phrase with the app's English to Chinese prompt (TranslationPrompt) and the two
 * phrases before it as context, as ConversationSession would send if each phrase were its own entry.
 * A piece of three words or fewer ending in a comma ("Wow,", "Okay, everyone,") joins the phrase after it,
 * as the session's short stitch does.
 *
 * Usage: PhrasePrompts <lines.txt> <prompts.tsv>
 * Output rows: line number, phrase number, phrases in the line, words up to the phrase's end, words in the
 * line, phrase text, prompt (a literal \n for each newline).
 */
public final class PhrasePrompts {
    private static final int CONTEXT = 2;

    static List<String> phrases(String line) {
        List<String> pieces = new ArrayList<>();
        for (String piece : line.trim().split("(?<=[,.?!;，。？！；])\\s+")) if (!piece.trim().isEmpty()) pieces.add(piece.trim());
        List<String> joined = new ArrayList<>();
        String pending = "";
        for (String piece : pieces) {
            String text = pending.isEmpty() ? piece : pending + " " + piece;
            boolean shortClause = text.split("\\s+").length <= 3 && text.matches(".*[,，、]$");
            if (shortClause) { pending = text; continue; }
            joined.add(text);
            pending = "";
        }
        if (!pending.isEmpty()) joined.add(pending);
        return joined;
    }

    public static void main(String[] args) throws Exception {
        List<String> context = new ArrayList<>();
        int number = 0;
        try (PrintStream out = new PrintStream(Files.newOutputStream(Paths.get(args[1])), false, "UTF-8")) {
            for (String raw : Files.readAllLines(Paths.get(args[0]), StandardCharsets.UTF_8)) {
                String line = raw.replace("\uFEFF", "").trim();
                if (line.isEmpty()) continue;
                number++;
                List<String> parts = phrases(line);
                int words = line.split("\\s+").length, upTo = 0;
                for (int index = 0; index < parts.size(); index++) {
                    String phrase = parts.get(index);
                    upTo += phrase.split("\\s+").length;
                    String earlier = String.join("\n", context.subList(Math.max(0, context.size() - CONTEXT), context.size()));
                    String prompt = TranslationPrompt.build(phrase, "EN", "ZH", earlier).replace("\r", "").replace("\n", "\\n");
                    out.print(number + "\t" + (index + 1) + "\t" + parts.size() + "\t" + upTo + "\t" + words + "\t" + phrase + "\t" + prompt + "\n");
                    context.add(phrase);
                }
            }
        }
    }
}
