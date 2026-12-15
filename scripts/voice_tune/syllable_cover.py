"""Greedy cover of rare tone syllables, for pick_sentences.py --cover (15/12/2026).

Why: the v3 training lines use 991 of 2,060 tone-syllable tokens, and 422 of those fewer than 10 times, so
the voice slips on rare syllables (先洗手 said as 洗洗手). This picks extra lines that bring every token
the phone is likely to meet up to FLOOR uses, plus a small bonus for token pairs it has never heard.

Tokens for a candidate line come from forward maximum matching on the shipped lexicon. sherpa-onnx's own
split can differ on a few words, so this is only for choosing; the picked lines then go through
sherpa_tokens.py for the exact IDs, and the coverage is measured again from those.
shortcut: max matching, not sherpa's segmenter; upgrade only if the measured coverage falls well short.

Invariant: scores only fall as lines are picked (each need is used up), so a lazy priority queue gives the
same picks as recomputing every score each round.
"""
import heapq
import math
from collections import Counter

FLOOR = 10
PAIR_BONUS = 0.2
UNSEEN_BOOST = 2.0


def load_lexicon(lines: list[str]) -> dict[str, list[str]]:
    words = {}
    for line in lines:
        parts = line.split()
        if len(parts) >= 2:
            words.setdefault(parts[0], parts[1:])
    return words


def segment(text: str, words: dict[str, list[str]], longest: int) -> list[str]:
    """Tone-syllable tokens of the Chinese characters in text, by forward maximum matching."""
    out, i = [], 0
    while i < len(text):
        for size in range(min(longest, len(text) - i), 0, -1):
            found = words.get(text[i:i + size])
            if found:
                out.extend(found)
                i += size
                break
        else:
            i += 1  # punctuation or an unknown character: no token
    return out


def weights(seen: Counter, everyday: Counter) -> dict[str, float]:
    """Worth of one more use of each token still under FLOOR: commoner in everyday text is worth more."""
    out = {}
    for token, freq in everyday.items():
        if seen[token] < FLOOR:
            out[token] = math.log1p(freq) * (UNSEEN_BOOST if seen[token] == 0 else 1.0)
    return out


def gain(tokens: list[str], need: dict[str, int], worth: dict[str, float], pairs: set) -> float:
    left, total = dict(), 0.0
    for token in tokens:
        have = left.get(token, need.get(token, 0))
        if have > 0:
            total += worth[token]
            left[token] = have - 1
    fresh = {pair for pair in zip(tokens, tokens[1:]) if pair not in pairs}
    return total + PAIR_BONUS * len(fresh)


def pick(candidates: list[tuple[str, list[str]]], seen: Counter, seen_pairs: set, everyday: Counter,
         count: int) -> list[str]:
    """Up to count texts, greedily, each the best remaining by gain per square root of its length."""
    worth = weights(seen, everyday)
    need = {token: FLOOR - seen[token] for token in worth}
    pairs = set(seen_pairs)

    def score(index: int) -> float:
        tokens = candidates[index][1]
        return gain(tokens, need, worth, pairs) / math.sqrt(max(len(tokens), 1))

    heap = [(-score(i), i) for i in range(len(candidates))]
    heapq.heapify(heap)
    picked = []
    while heap and len(picked) < count:
        stale, index = heapq.heappop(heap)
        fresh = score(index)
        if fresh <= 0:
            continue
        if heap and fresh < -heap[0][0]:
            heapq.heappush(heap, (-fresh, index))
            continue
        text, tokens = candidates[index]
        picked.append(text)
        for token in tokens:
            if need.get(token, 0) > 0:
                need[token] -= 1
        pairs.update(zip(tokens, tokens[1:]))
    return picked
