<!--
Fill in each section (RFP §19.15). Write in ASD-STE100 English: short sentences, active voice.
Write "None" when a section does not apply. Remove these comments.
-->

## Scope

<!-- What this PR does, and the plan card or issue that it is for (for example "Card 1.37" or "#12"). What it does not do. -->

## Changed contract

<!--
Each public contract that changes, or "None": a capability (query or data), the SDK
(`sdk/widget`, `sdk/provider`, `sdk/manifest`), an API route, an event, a stored file format,
a `plugins.snapshot.json` entry, a dependency or `allowBuilds`.
A change of a stored format or a plugin version needs a migration and a fixture of the previous version (INV-019).
-->

## Tests

<!-- The tests that you added and what each one proves. The commands that you ran, with the result. -->

- [ ] `pnpm install --frozen-lockfile`
- [ ] `pnpm turbo build test typecheck lint`
- [ ] For a widget: `pnpm golden:update` in Docker, and `git status` shows no changed file of a different widget

## Hardware risk

<!--
What can go wrong on the Raspberry Pi 2 and the display, or "None (no change to display, GPIO,
SPI, memory or CPU use)". Examples: a new native or large dependency, more memory or CPU on
the Pi 2 (32-bit ARM, 1 GB), a change to the refresh path (180 s minimum, sleep after each refresh).
-->

## Acceptance criteria

<!-- The acceptance criterion of the card (docs/plan.md) or of the issue, and how this PR meets each part. Say what is not proven. -->

## Decisions (ADR)

<!--
Links to each ADR that this PR uses or changes (docs/adr/). Keep confirmed, proposed and pending
items separate. A new reversible default goes into ADR-0018 with [PROPOSED].
Do not implement an item with the status Pending.
-->

## Screenshots (plugin PRs)

<!--
For a widget: attach the PNG files of `pnpm preview <id>` (from .preview/<id>/), at least
full-default.png and minimal-min.png. For a provider: say how you made the recording
(`pnpm record <id>`) and confirm that you read it for secrets.
-->

## Checklist

- [ ] No secret (API key, token, password, personal data) in code, recordings, logs, tests or screenshots
- [ ] Each new file in an `assets/` folder has an entry in its `licenses.json`
- [ ] No new dependency, or the maintainer agreed to it in an issue
- [ ] Commit messages in English with a Conventional Commits prefix
