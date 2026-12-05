# Security

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's private vulnerability reporting:
**Security → Report a vulnerability** on
[github.com/Eugenesis911/render-bender](https://github.com/Eugenesis911/render-bender/security/advisories/new).
We'll reply within a week and agree on a disclosure date with you.

Only the latest release is supported.

## What the app does with your data

- **Keys.** OpenRouter keys are stored in `keys.json` in the data folder, encrypted with Electron `safeStorage` (DPAPI on
  Windows, the system keychain on Linux). On Linux without a keychain the key is stored in plain text and Settings says
  so. Keys are sent only to `openrouter.ai` and are masked (`sk-or-***`) in logs.
- **Network.** The app talks to `openrouter.ai` (LLM and image calls with your key) and to GitHub Releases (update
  check). Nothing else: no accounts, analytics or telemetry.
- **Local files.** The database, images and logs stay in the data folder. Logs contain request metadata (method, path,
  model, status, timing), never prompts or keys.
- **Updates** are downloaded from GitHub Releases and verified by `electron-updater` against the SHA-512 in
  `latest.yml`. Until the Windows installer is code-signed, that hash is the integrity check.

## Out of scope

Prompt injection through images or references you load yourself, costs of calls you start, and issues in OpenRouter or
model providers.
