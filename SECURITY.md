# Security

## Report a problem

Report a vulnerability in private. On GitHub, open the **Security** tab of this repository and
choose **Report a vulnerability**. Do not open a public issue for a security problem.

Include the app version or commit, the phone and Android version, and the steps to reproduce.

This is a prototype maintained by one person. Expect a first reply within two weeks.

## What is in scope

- The app code in `src/`, `native/` and `plugins/`.
- The model installer: files are pinned to one revision and checked by size and SHA-256
  (`config/*.json`, `native/recognition/ModelInstaller.java`). A way to install an unchecked
  file is a vulnerability.
- Anything that sends audio, transcripts or a voiceprint off the phone without the user's choice.

## What is out of scope

- Problems in third-party models and runtimes. Report those to their publishers
  (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
- Advisories in development tooling that is not part of the built app.

## Secrets

The app needs no API key. Never commit keys, keystores, recordings or model files.
`.local/` is ignored by git and is the place for all of them.
