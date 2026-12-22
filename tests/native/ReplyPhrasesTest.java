package com.translater.recognition;

/** Finished phrases leave while the wearer is still talking, and nothing leaves before it has settled. */
public final class ReplyPhrasesTest {
    private static void check(boolean held, String what) { if (!held) throw new AssertionError(what); }

    /** SenseVoice's tokens for this text, a word every 0.3 s from the start, and as much audio, loud but for the gaps. */
    private static ReplyPhrases.Phrase hear(ReplyPhrases phrases, String text) { return hear(phrases, text, 0.3f); }

    private static ReplyPhrases.Phrase hear(ReplyPhrases phrases, String text, float pace) {
        String[] tokens = text.replaceAll("([,.?])", "|$1").replace(" ", "| ").split("\\|");
        float[] stamps = new float[tokens.length];
        int word = -1;
        for (int index = 0; index < tokens.length; index++) stamps[index] = (tokens[index].matches("[,.?]") ? word : ++word) * pace;
        float[] samples = new float[Math.round((word + 1) * pace * ReplyHold.RATE)];
        // The last 0.1 s before each word is quiet.
        for (int index = 0; index < samples.length; index++) samples[index] = index / (float) ReplyHold.RATE % pace > pace - 0.1f ? 0 : 0.1f;
        return phrases.next(tokens, stamps, samples);
    }

    public static void main(String[] args) {
        ReplyPhrases phrases = new ReplyPhrases();
        check(hear(phrases, "We landed today.") == null, "a mark with nothing after it is only where the audio stops");
        check(hear(phrases, "We landed today and.") == null, "it moves as he goes on");
        ReplyPhrases.Phrase first = hear(phrases, "We landed today. The hotel.");
        check(first != null && first.text.equals("We landed today."), "a finished sentence leaves with him still talking");
        // The third word starts at 0.6 s and the fourth at 0.9 s, with the quiet from 0.8 s.
        check(first.at >= 0.8f * ReplyHold.RATE && first.at <= 0.9f * ReplyHold.RATE, "cut in the quiet between the words, at " + first.at);
        check(hear(phrases, "We landed today. The hotel.") == null, "what follows is judged afresh");

        // The first words change with every decode; the ones before the mark do not.
        ReplyPhrases restless = new ReplyPhrases();
        hear(restless, "It should just work like this. And.");
        check(hear(restless, "Let should just work like this. And then.").text.equals("Let should just work like this."), "only the words before the mark must settle");

        ReplyPhrases changing = new ReplyPhrases();
        hear(changing, "It works until my. And.");
        check(hear(changing, "It works until midnight. And then.") == null, "a word still changing keeps its sentence");
        ReplyPhrases moved = new ReplyPhrases();
        hear(moved, "Come here now. And.");
        check(hear(moved, "Please do come here now. And then.") == null, "the same words somewhere else are other words");

        // A comma needs enough before it to be worth saying alone.
        ReplyPhrases commas = new ReplyPhrases();
        hear(commas, "Well, okay then, we.");
        check(hear(commas, "Well, okay then, we can.") == null, "a few words wait for the rest");
        hear(commas, "If the trains are not busy, we.");
        check(hear(commas, "If the trains are not busy, we can.").text.equals("If the trains are not busy,"), "a long enough clause does not");

        // No mark at all: before a word that joins two clauses, once enough of the second has been said.
        ReplyPhrases joins = new ReplyPhrases();
        hear(joins, "you develop a really big shadow and you");
        check(hear(joins, "you develop a really big shadow and you.") == null, "one word after it may still be a list");
        ReplyPhrases.Phrase clause = hear(joins, "you develop a really big shadow and you grow it");
        check(clause != null && clause.text.equals("you develop a really big shadow"), "a clause leaves before the word that joins the next");
        hear(joins, "bring some bread and some milk");
        check(hear(joins, "bring some bread and some milk") == null, "too little before it to be worth saying alone");

        // Two finished sentences leave together; a restart forgets.
        ReplyPhrases two = new ReplyPhrases();
        hear(two, "Come in. Sit down. We.");
        check(hear(two, "Come in. Sit down. We have.").text.equals("Come in. Sit down."), "up to the last mark");
        hear(two, "Come in. We.");
        two.restart();
        check(hear(two, "Come in. We have.") == null, "nothing to agree with after a restart");

        // Nobody pauses and the recogniser writes no mark at all.
        ReplyPhrases endless = new ReplyPhrases();
        String run = "one two three four five six seven eight nine ten";
        hear(endless, run);
        check(hear(endless, run) == null, "short enough to wait for a mark");
        ReplyPhrases long1 = new ReplyPhrases();
        hear(long1, run, 1f);
        ReplyPhrases.Phrase forced = hear(long1, run, 1f);
        check(forced != null && forced.text.split(" ").length >= ReplyPhrases.COMMA && !forced.text.endsWith("ten"), "too long: cut between two words");

        // No times, no cut: a guessed one lands inside a word.
        check(new ReplyPhrases().next(new String[] { " a", "." }, new float[0], new float[16000]) == null, "no times");
        check(new ReplyPhrases().next(new String[0], new float[0], new float[16000]) == null, "no words");
    }
}
