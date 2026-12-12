# Ambient interpreter product intent

This is the shared product contract for Codex, Claude and subsequent contributors. It records the developer's explicit direction; implementation milestones must preserve this scope.

## Intended experience

The primary use case is a visitor who does not speak Chinese taking part in a Chinese-speaking family's conversation, especially around a meal. The family speaks Mandarin and also the Henan dialect. Standard Mandarin benchmarks alone are insufficient. Family names, kinship terms, colloquial replies, dialect switching and people talking across the table belong in the acceptance set.

Start a conversation once, put the controls away, and talk naturally. The interpreter follows nearby people, pauses, interruptions and overlapping speech. It keeps each person's identity stable through the conversation and makes translated speech understandable through ordinary headphones or earbuds. The wearer keeps both earbuds. Other people should not need to install an app or share an earbud.

Groups and noisy, spacious environments are central requirements. A quiet two-person demonstration is a useful test fixture, not the product definition. Apple Live Translation is an experience benchmark. The developer's dissatisfaction with Timekettle is the motivation to test actual conversational usefulness rather than reproduce its interaction pattern.

## Requirements

1. **Continuous interaction:** no tap-to-speak, manual language switching, or mandatory pause for the app to finish. Preserve incoming speech while translation plays. Make start, stop and interruption behaviour reliable.
2. **Stable people:** track separate speakers, including people speaking the same language. Support recognisable labels such as Woman 1, Man 2 and Boy 1 as editable aliases. Keep a stable internal identity independently of the alias. Display uncertainty when a match is weak. Language, pitch and loudness alone must not masquerade as identity.
3. **Conversation awareness:** distinguish participants from unrelated nearby conversations. Handle joining, leaving, returning and simultaneous speech. Allow a simple optional correction or focus action without making manual selection the normal interaction.
4. **Headwear independence:** support ordinary audio output devices and exploit microphone streams, channels and useful controls when actually available. Discover capabilities; do not hard-code a brand or assume every headset exposes its internal microphones. Device-specific enhancement must fit the same application.
5. **Natural timing:** deliver coherent meaning incrementally, with stable voices or spatial cues that help associate speech with people. Measure when useful translated audio arrives and how delay grows throughout a conversation.
6. **Two-way communication:** translate the wearer for other people and translate their speech for the wearer. Verify the physical output route. An internal label saying “speaker” or “earbuds” is insufficient.
7. **Local first:** S24-class Android hardware and Chinese/English are the first development target. Keep explicit online options; a configured API key is not consent to send a conversation online. Report recognition, translation and voice-generation locality separately.
   Internet may be unavailable during visits to China. The essential conversation path must start after a cold launch with Wi-Fi and mobile data off, using files prepared before travel. A computer development server is also a dependency to remove. Online enhancements must remain optional; missing files require an honest setup error, not silent network use.
8. **Truthful evidence:** separate code tests, recorded-audio benchmarks, physical-device observations and live human conversation. A successful clean caption does not establish group identity, noise robustness or natural interaction.

## Compute and cost

The product must not depend on an expensive conversational cloud model for every phrase. Use specialist neural speech/translation models where they help, conventional signal processing where it is effective, and deterministic session/routing logic. Compare phone quantisation against quality, latency, memory and sustained battery use together. A model fitting in RAM is not sufficient. Larger models must demonstrate a useful improvement to earn their cost and delay.

## Engineering consequences

Maintain participant identity, recognition state and translation context across capture chunks. Provide an audio timeline that can carry multiple simultaneous speakers. Keep device capabilities, speaker identity, source language and physical playback routing as separate concepts.

Work on a usable phone baseline alongside bounded experiments for separation, speaker tracking, conversation-partner selection and simultaneous translation. These are technical workstreams, not permission to start extra agents or buy hardware. Keep the group/noise experiments in the active delivery plan rather than indefinitely postponing them behind interface polish.

The current app is a prototype. Hands-free capture and translation have run on the S24, with poor quality reported. Reliable group identity, overlapping-speech recovery, full-duplex echo control and separate speaker/earbud playback remain open. Preserve and improve the working components without presenting them as completion of this contract.

The supporting evidence and experiment plan are in [Ambient interpreter research](AMBIENT_INTERPRETER_RESEARCH.md). This contract and that report supersede conflicting scope or hardware assertions in older plans. The latest direct instruction from the developer always takes precedence.
