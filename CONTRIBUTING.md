# Contributing to Render Bender

Thanks for looking. Render Bender is a small desktop app with a long design document: read [SPEC.md](SPEC.md) first
(it is in Russian; a translator does fine). Every non-obvious decision is written down there with its reason, and a
change that contradicts it should update it.

## Setup

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Node.js 24, pnpm 10. Put development keys into `.env.local` (see `.env.example`) or enter them on the first-run screen.
Run experiments with `RB_DATA_DIR=<some folder>` so your real data stays untouched.

## Checks run locally, not in the cloud

There is no GitHub Actions or any other cloud CI, on purpose. Before every commit run:

```bash
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
```

Before a release also `pnpm install --frozen-lockfile` and `pnpm build:win` (or `pnpm build:unpack` on Linux). A pull
request is ready when all of these are green on your machine; paste the tail of the output into the description.

## Tests

Tests catch broken behavior, not a particular implementation:

- A good test fails when behavior breaks and stays green when the code is rewritten with the same behavior.
- Main-process modules are tested against a real temporary SQLite database (`openDb` on a temp folder), not mocks.
- Mock only external boundaries: OpenRouter (`fetchImpl` / `call`), time, the file system where it matters. Checking the
  payload sent to OpenRouter is fine — that call is the behavior.
- Don't write tests for markup, CSS classes, snapshots, exact UI copy or constants. Don't repeat the implementation in
  the expected value.
- A migration gets a test that opens a database at the previous version, fills it, and opens it again.

## Database

Migrations are an array of SQL in `src/main/db.ts`, the number is `PRAGMA user_version`. They only add: never drop a
column or rewrite data that users already have, never change `appId`, never overwrite a setting the user chose.

## Translations

UI strings live in `src/renderer/src/i18n/en/<screen>.ts` with the Russian twin in `ru/<screen>.ts`; user-facing texts of
the main process (errors, dialog titles, built-in placements) live in `src/main/locales/{en,ru}/`. English is the source
of keys: the Russian dictionary is typed as `Widen<typeof en>`, so `pnpm typecheck` fails if a key is missing or extra.

- Call `t('board.chat.send')` / `t('feed.count', { count })`; placeholders are `{name}`, plurals are
  `{ one, few, many, other }` objects picked by `Intl.PluralRules`. Sentences with links or `<code>` inside go through
  `rich(t('…'), { link: <a … /> })` so translators control word order.
- Numbers and dates use `locale()` from the same module, never a hard-coded `'ru-RU'`.
- `src/shared/i18n.test.ts` fails on Cyrillic outside comments in `src/renderer/src`, on placeholders that differ
  between languages and on Russian plurals without all four forms.
- LLM prompts in `src/main` stay in Russian (the behavior is tuned on them). The interface language only switches the
  language the model writes user-facing text in: `llmLang()` in `src/main/i18n.ts`.

Adding a language: a new dictionary of the same type in both places, an entry in `LANGS`/`LANG_NAMES` in
`src/shared/i18n.ts`, and a line in `llmLang()`.

## Commits

One logical step per commit. The history is in Russian, short imperative-free statements of what changed:
«Ключи OpenRouter в приложении: онбординг, настройки, safeStorage». English messages are welcome too — just keep them
specific. No `--no-verify`, no force-push to `main`.

## License

By contributing you agree that your contribution is licensed under [AGPL-3.0-only](LICENSE).
