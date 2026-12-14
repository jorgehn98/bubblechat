# AGENTS.md

Guidance for coding agents working in this repository. Read it with [README.md](README.md) (setup, configuration, operation), [CONTRIBUTING.md](CONTRIBUTING.md) and, before any UI change, [DESIGN.md](DESIGN.md).

## What this is

BubbleChat is an open-source (AGPL-3.0), self-hosted AI chat widget that agencies set up for their clients: an admin and client panel, an embeddable widget, knowledge, catalogue, contact capture, the operator's own webhook and MCP tools, privacy tooling and per-client cost. One Next.js process with its worker, Postgres with pgvector, and OpenRouter as the only model provider.

## Toolchain

- pnpm 12.28.0 (`packageManager`) and Node.js 26.14.0 (`devEngines.runtime`); pnpm downloads that Node.js on install, so check with `pnpm exec node -v`, not `node -v`.
- Exact versions are recorded in [docs/decisions/0002](docs/decisions/0002-lenguaje-y-frameworks.md). Do not downgrade silently; if a pinned version does not exist or clashes, say so in the PR.
- TypeScript 7 has no programmatic API: the guardians use `@typescript/typescript6`.
- Check the current documentation of a library before using an API you have not seen in this code.

## Commands

```sh
pnpm install
pnpm db:up                # Postgres + pgvector on 127.0.0.1:55432 (compose project "bubblechat", shared by every checkout)
pnpm dev                  # http://localhost:3000
pnpm typecheck            # app and widget
pnpm lint                 # oxlint, warnings fail
pnpm test                 # unit + integration (integration needs pnpm db:up)
pnpm test:unit | pnpm test:integration
pnpm build && pnpm build:cli && pnpm build:widget
pnpm validate             # what CI runs: typecheck, lint, test, build, widget budget
pnpm db:generate --name <owner>_<description>
```

CI (`.github/workflows/ci.yml`) runs `pnpm validate` and a gitleaks scan of the full history; `main` requires both. `tsconfig.json` is incremental: after changing exported types, delete `tsconfig.tsbuildinfo` if `pnpm typecheck` looks suspiciously green.

## Architecture

Screaming architecture by domain, with boundaries enforced by tests:

- `src/cores/<core>/` owns its rules, data and tables. Other code imports a core only through its `index.ts`. `architecture/owners.json` lists every owner, its level, table prefix and public channels; the guardians in `tests/guardians/` fail when the code disagrees. A new core, channel or table prefix is added to `owners.json` in the same change ([architecture/README.md](architecture/README.md)).
- `src/platform/` is shared infrastructure (config, db, jobs, events, outbound HTTP, i18n, money…) and never imports a core.
- `src/crosscut/` spans several cores (privacy, metrics). `src/app/` is composition only (Next.js routes, widget API). `src/ui/` holds panel components, `src/styles/tokens.css` the design tokens, `widget/` the Preact widget.
- Each core records its decisions in `docs/cores/<core>.md` (IDs such as `AGT-D4`); cross-cutting decisions live in `docs/decisions/`. Both are written in Spanish. Change the record when you change a decision.
- Jobs run on pg-boss; a core's jobs are registered from `src/instrumentation.ts`, and handlers receive ids only.

## Database

- Tables are declared only in the owner's `schema.ts`, with its prefix (`plt_`, `mdl_`, `cat_`…). Migrations are named `<owner>_<description>`, touch only that owner's objects, and are immutable once merged. The server applies pending migrations on start under an advisory lock.
- Every client-scoped read registers a case in `tests/guardians/scoped-reads.ts`.
- Integration tests create a fresh database per run from `TEST_DATABASE_URL`. A test that seeds large amounts of data cleans it up (`onTestFinished`), because files share the run's database.

## Product rules that are easy to break

- **No caps on the model's work.** Turns, tools, output tokens, steps and history have no default limit; the only limits are anti-abuse ones per visitor (IP, /48, session, input size, uploads, sign-in) and the per-bot spend cap, which is optional and off by default. Optional per-bot limits (reasoning effort, output tokens, turn and tool timeouts, steps, tool calls, history window, MCP concurrency) live in the bot's Agent tab and are off by default: off means nothing is sent or applied.
- **No global ceilings.** Never add a limit per bot, client or instance that would stop a busy site with many visitors; rate-limit maps evict old keys instead of rejecting. Large imports and exports stream or work in batches with bounded memory.
- **Outbound requests** to customer URLs (webhooks, MCP, dynamic sources) go through `src/platform/outbound` and its SSRF policy; never call `fetch` on a customer URL directly.
- **Secrets** (customer keys, secret headers) are encrypted at rest; never log request bodies, query parameters or visitor text. Database errors are sanitised before they reach a logger.
- **Prompt caching:** chat requests send the conversation id as `session_id` and a top-level `cache_control`. Keep the system prompt, tool rules and tool list stable across turns of a conversation.
- **Widget:** stays under 40 KB gzip (`pnpm build:widget` fails otherwise) and renders inside a Shadow DOM. Its HTTP contract is [docs/widget-api.md](docs/widget-api.md).
- **Panel forms:** use `useFormAction` (`src/ui/templates/use-form-action.ts`), not React's `useActionState` (the linter refuses it), and `ActionForm` for a form whose action has no state: a failed network must not lose what was typed.
- **UI:** styles only through the tokens in `src/styles/tokens.css`; every user-facing text exists in Spanish and English; panel and widget target WCAG 2.2 AA, light and dark, from 320 px up.

## Conventions

- Code, identifiers, comments, README, CONTRIBUTING and SECURITY are in English; `docs/decisions/`, `docs/cores/` and `docs/legal/` are in Spanish.
- Comments explain non-obvious reasons and invariants, not what the code says.
- Conventional Commits (`fix(widget): …`, `feat(knowledge): …`), no AI signatures or `Co-Authored-By` lines. Small, focused PRs against `main`.
- Every behaviour change comes with its test. Tests never use the network; real model calls are for manual verification only, with a cheap model configured on a test bot, never as a product default.
- Never commit client names or real customer data: use fictitious examples. Keep local notes in `work/` (git-ignored) and secrets in `.env`.

## Releases

A `v<version>` tag publishes `ghcr.io/jorgehn98/bubblechat:<version>` (never `latest`) through `.github/workflows/release.yml`. The tag must match `package.json` and point at a commit whose CI passed; a published version is never overwritten, so a bad release is fixed with the next patch. Update `CHANGELOG.md` in the same change as the version bump.