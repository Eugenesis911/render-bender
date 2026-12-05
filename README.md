# Render Bender — AI creative studio

**An AI art director for ad creatives that learns from your ratings.** Your OpenRouter keys, everything local, no
accounts, no telemetry.

[Русская версия](README.ru.md) · [Website](https://renderbender.app) ·
[Download](https://github.com/Eugenesis911/render-bender/releases/latest)

![Board: chat with the art director, generations feed, generation panel](docs/readme/board.png)

Render Bender is a Windows desktop app where the whole loop of making an ad creative lives in one window: you
talk the concept through with an LLM art director, it hands you a JSON prompt, you generate drafts on a cheap model,
rate them, and the next round already knows what worked. Images and LLM calls go through
[OpenRouter](https://openrouter.ai) on your own key, so you pay per image instead of a monthly subscription.

## What makes it different

- **Agents that learn from your ratings.** An agent is an art director for one job: "hiring ads for truck drivers", "B2B
  statics", "carousels". Feed it references (competitors, your winners) — it breaks each one into a structured JSON tree
  (composition, color, typography, persuasion, weaknesses…) and mixes blocks from different references into new concepts.
  Mark its images ✓ or ✗ with a comment: the last ratings go into every next prompt, and the agent distills them into a
  playbook you can edit.
- **Lessons from "Attention".** Comment on any generation with ➕ or ➖, optionally circle a region. The LLM turns the
  comment into a general rule ("mascot with a headset: say where the microphone ends") that applies on the board, the
  project or everywhere, and can be tied to one image model.
- **Placements with danger zones.** Pick where the creative goes — Instagram, Reels, TikTok, YouTube Shorts, Facebook
  covers, Google Ads/PMax, website hero. The app knows the size and the zones covered by UI (measured from the official
  templates), puts the composition into the prompt in canvas coordinates, shows the zones over every image and exports
  the right crops.
- **Spend by project.** Every paid call is logged with its board and project: chat turns, images, reference breakdowns,
  bank analysis. The Spend screen breaks it down by key, day, project, model and board, and survives deleting boards.
- **Bank, work packs, rules, project context.** Save winners with an automatic analysis (title, tags, the path that led
  there), group finals into named packs with a folder of crops per placement, keep brand books and style rules that every
  board of the project sees.

![Agent: a run built from broken-down references, with its image approved](docs/readme/agents.png)

## What it costs

You pay OpenRouter directly. Measured in November 2026:

| What                                      | About           |
| ----------------------------------------- | --------------- |
| Draft image, GPT Image 2.5 Flare low      | $0.006–0.009    |
| Chat turn with the art director, Opus 5.5 | from $0.04      |
| Reference breakdown by an agent, Opus 5.5 | $0.056 an image |

New installs default to Claude Sonnet 5.5 for chat and agents (half the price of Opus 5.5). Before a chat turn and before
an agent run the app shows an estimate based on OpenRouter prices.

![Spend by key, day, project, model and board](docs/readme/spend.png)

## Install

Windows 10 or 11, 64-bit. Pick one:

- **One command** in PowerShell:

  ```powershell
  irm https://raw.githubusercontent.com/Eugenesis911/render-bender/main/install.ps1 | iex
  ```

  [`install.ps1`](install.ps1) downloads the latest installer from GitHub Releases, checks its SHA-256 against the one
  GitHub publishes, and runs it. Read it first if you like: it is under 60 lines.

- **By hand**: download `render-bender-<version>-setup.exe` from
  [github.com/Eugenesis911/render-bender/releases/latest](https://github.com/Eugenesis911/render-bender/releases/latest)
  and run it. The installer is not code-signed yet, so Windows may show "Windows protected your PC": click **More info →
  Run anyway**.

- **From source**, see [below](#build-from-source).

Either way it installs per user, without admin rights. The app then updates itself: it checks GitHub Releases on start
and every 6 hours and shows an "update available" chip in the header. Nothing is installed until you click it.

**Linux and macOS**: no builds yet. The app is plain Electron and should run from source, but it is not tested there.

## Getting an OpenRouter key

1. Sign up at [openrouter.ai](https://openrouter.ai) and add credits at
   [openrouter.ai/settings/credits](https://openrouter.ai/settings/credits). $5 is plenty to start.
2. Create a key at [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys).
3. Paste it on the first-run screen. One key is enough. In **Tools → Settings** you can add separate keys for images and
   for service calls if you want to see the spend separately in your OpenRouter dashboard.

## Where your data lives

| OS      | Folder                     |
| ------- | -------------------------- |
| Windows | `%APPDATA%\Render Bender\` |

Inside: `db.sqlite` (projects, chats, prompts, bank, agents), `assets/` (images by hash), `logs/` (one JSON line per
event, keys masked) and `keys.json` (your keys, encrypted with Windows DPAPI). Exported files for placements go to `Pictures\Render Bender` by default. Don't put the data folder in OneDrive
or Dropbox: SQLite WAL breaks there.

## Privacy

The app talks to two hosts only: **OpenRouter** (`openrouter.ai`, your prompts, images and keys — that is the whole point)
and **GitHub Releases** (`github.com`, to check for updates; no data is sent). No accounts, no analytics, no telemetry,
no crash reporting. Requests to OpenRouter carry the app attribution headers (`HTTP-Referer: https://renderbender.app`,
`X-OpenRouter-Title: Render Bender`) so the app shows up in OpenRouter rankings; they contain nothing about you.

## Build from source

Requirements: Node.js 24, pnpm 10 (`corepack enable`), git.

```bash
git clone https://github.com/Eugenesis911/render-bender && cd render-bender
pnpm install --frozen-lockfile
pnpm build && pnpm start   # run the app

pnpm dev            # run with hot reload
pnpm build:win      # Windows installer in dist/
pnpm build:unpack   # unpacked app in dist/, any OS
```

In development you can put keys into `.env.local` in the project root (`OPENROUTER_KEY_CHAT`, `OPENROUTER_KEY_IMAGE`,
`OPENROUTER_KEY_META`, see `.env.example`); environment variables override keys saved in the app. `RB_DATA_DIR=<folder>`
isolates the database, images, logs and browser profile — use it for experiments.

Checks before every commit (there is no cloud CI): `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`.
See [CONTRIBUTING.md](CONTRIBUTING.md).

The full design document — every decision and why — is [SPEC.md](SPEC.md) (in Russian).

## License

[AGPL-3.0-only](LICENSE). You can use, study, change and share Render Bender. If you distribute a modified version or run
it as a network service, you have to publish your changes under the same license.
