import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import process from 'node:process';

/** Compile the same signal maths shipped in the APK, keeping generated classes out of source. */
for (const [area, name, description, ...needs] of [
    ['speech', 'AudioChannelMetrics', 'native channel measurements distinguish duplicated, opposing, independent and silent signals'],
    ['speech', 'OutputRoutePolicy', 'native output policy sends wearer translations to headphones when present and the other party to the speaker'],
    ['speech', 'PlaybackPath', 'native headphone lines use the call link while a reply holds it open, and never the phone itself'],
    ['speech', 'WavPcm', 'native playback reads synthesised 16-bit WAVs exactly, including unset data sizes, and rejects other encodings'],
    ['speech', 'OfflineVoicePolicy','native offline policy rejects network, missing, wrong-language and Cantonese-region voices'],
    ['speech', 'VoiceChoicePolicy', 'native voice choice speaks with the first preferred voice installed, and a cloud voice only with a network'],
    ['speech', 'NeuralVoicePolicy', 'native neural voices speak only when asked for first and installed, and never text they would drop words from'],
    ['speech', 'EnglishPhonemes', 'native English phonemes pronounce every word, regular ending and whole number, or refuse the whole text'],
    ['recognition', 'ReferenceQueue', 'native echo reference is released in order just before the capture that can echo it, never stale'],
    ['recognition', 'RollingCommit','native rolling recognition releases stable words once, as whole clauses, across a moving window'],
    ['recognition', 'ReplyHold', 'native reply button takes its press out of the room audio whole, and answers every press once'],
    ['recognition', 'ReplyEnd', 'native tapped reply ends soon after the wearer stops, never before they speak, whoever else is talking', 'ReplyHold'],
    ['recognition', 'ReplyPhrases', 'native open microphone sends finished phrases while the wearer is still talking', 'ReplyHold', 'RollingCommit', 'DecodeWindow'],
    ['recognition', 'ReplyLevels', 'native reply levels tell the wearer from the phone at each microphone', 'ReplyEnd', 'ReplyHold'],
    ['recognition', 'ReplyWords', 'native reply words are told from the ones the recogniser makes up for silence'],
    ['recognition', 'HeadsetQueue', 'native reply uses headphone audio when it is real and the phone whenever it is late, silent or gone', 'ReplyHold'],
    ['recognition', 'HeadsetMicPolicy', 'native reply microphone belongs to the headphones being worn, and only Bluetooth needs a call link'],
    ['recognition', 'MediaTap', 'native headphone tap is counted once whichever play or pause code it arrives as'],
    ['recognition', 'DecodeWindow', 'native forced cuts fall in the quietest moment, and only long silent pieces are decoded again'],
    ['recognition', 'InputGain','native input gain raises distant speech without amplifying room noise or clipping close speech'],
    ['recognition', 'PitchGender', 'native pitch judges male and female voiced signals and refuses silence, noise and clips too short to hear'],
    ['recognition', 'SessionRecorder', 'native session recorder writes a valid stereo WAV with raw and processed channels and timed events'],
    ['recognition', 'KeptLogFile', 'native kept log survives kills and gaps without losing or repeating a line, and never deletes one'],
    ['recognition', 'WavSource', 'native test input reads 16 kHz PCM channel 0, skips extra chunks and rejects other formats'],
    ['recognition', 'ModelInstaller', 'native model installer resumes, verifies and never exposes a corrupt, partial or cancelled file'],
    ['recognition', 'VerifiedStamp', 'native start skips model hashing only while every checked file is exactly as it was when it passed'],
    ['recognition', 'ModelShelf', 'native recognisers of both modes stay loaded, one owner each, unless memory is short'],
    ['recognition', 'EnduranceLog', 'native endurance log reports once a minute, keeps the worst values and words lost audio as time behind'],
    ['translate', 'ReadAhead', 'native translation model is read ahead of its load whole, and a missing file is left for the loader'],
    ['translate', 'TranslationPrompt', 'native translation prompt rewrites dialect, labels context as reference only and refuses other pairs'],
]) test(description, context => {
    const extension = process.platform === 'win32' ? '.exe' : '';
    const executable = name => process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', name + extension) : name;
    const javac = executable('javac');
    if (spawnSync(javac, ['-version']).status !== 0) { context.skip('A JDK is required for native signal verification'); return; }
    const directory = mkdtempSync(join(tmpdir(), 'translater-audio-metrics-'));
    try {
        const compiled = spawnSync(javac, ['-encoding', 'UTF-8', '-d', directory,...[name, ...needs].map(file => `native/${area}/${file}.java`), `tests/native/${name}Test.java`], { encoding: 'utf8' });
        assert.equal(compiled.status, 0, compiled.stderr);
        const measured = spawnSync(executable('java'), ['-cp', directory, `com.translater.${area}.${name}Test`], { encoding: 'utf8' });
        assert.equal(measured.status, 0, measured.stderr);
    } finally { rmSync(directory, { recursive: true, force: true }); }
});
