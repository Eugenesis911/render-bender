# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow [SemVer](https://semver.org/);
until 1.0 a minor version may change behavior.

## [0.4.0] — 2026-12-05

First public release.

### Added

- OpenRouter keys are entered in the app: first-run screen, Tools → Settings, encrypted with the OS keychain. One key is
  enough for chat, images and service calls; separate keys are optional. Keys from an old `.env.local` are imported once.
- English interface next to Russian; the language follows the system and can be switched in Settings. Existing installs
  stay in Russian. LLM answers (art director, reference breakdowns, lessons, agent playbooks, bank analysis) follow the
  interface language.
- Cost estimate before a chat turn and before an agent run, from OpenRouter prices.
- Automatic updates from GitHub Releases: a quiet check on start and every 6 hours, an "update available" chip in the
  header, install on click.
- App attribution headers on every OpenRouter request.
- One-command install for Windows: `install.ps1` downloads the latest release, checks its SHA-256 and runs it.

### Changed

- New installs default to Claude Sonnet 5.5 for chat and agents instead of Opus 5.5. Existing installs keep their models.
- The chat model choice moved from the window's local storage to the app settings.

## [0.3.2] — 2026-12-04

- On HTTP 402 the app tells which money ran out: the account balance or the key limit. Balance chip in the header.

## [0.3.1] — 2026-11-20

- Agents answer in the board chat; the conversation is shared between the art director and agents.

## [0.3.0] — 2026-11-20

- Agents: references with JSON breakdowns, runs in mix / style / auto modes, ✓/✗ ratings, distilled playbooks.

## [0.2.0] — 2026-11-10

- Spend screen by key, day, project, model and board.
- Project context: theses and design systems with images, copying between projects.
- Work packs: pick in the feed → a named pack with a folder of crops.

## [0.1.0] — 2026-11-01

- Boards with chat, prompt versions and a generations feed; queue, presets, references, partial previews.
- Bank with automatic analysis, "to work" with placement crops, "attention" lessons, rules, pinned assets and references.
- Model benchmark, logs, PM notes widget, Windows installer.
