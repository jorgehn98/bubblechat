# BubbleChat

Open source, self-hosted AI chat widgets for people who build chatbots for their clients. One Docker image and Postgres; no third-party accounts beyond the model provider (OpenRouter).

> **Status:** early development (stage 1). Nothing here is ready for production yet.

## Requirements

- [pnpm](https://pnpm.io) 12. The project pins pnpm 12.28.0 in `packageManager` and Node.js 26.14.0 in `devEngines.runtime`: any recent pnpm switches to the pinned version and downloads that Node.js on install, so the Node.js on your system does not matter. Check with `pnpm exec node -v`.
- Docker with Compose, for Postgres (`pgvector/pgvector:1.0.0-pg19`) and to build the image.

## Getting started

```sh
pnpm install
cp .env.example .env     # then fill in every empty value (see below)
pnpm db:up               # Postgres with pgvector on 127.0.0.1:55432
pnpm dev                 # http://localhost:3000
```

On start the server validates its configuration (and exits with the list of invalid variables, without printing their values), applies pending database migrations and starts the job worker. If the migrations fail it exits instead of serving.

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection URL (`postgres://` or `postgresql://`). |
| `BUBBLECHAT_PUBLIC_URL` | yes | Public URL of the instance (`http` or `https`). |
| `BUBBLECHAT_SECRET_KEY` | yes | 32 random bytes in base64; encrypts secrets stored in the database. `openssl rand -base64 32`. |
| `BETTER_AUTH_SECRET` | yes | Session signing secret, at least 32 characters. |
| `BETTER_AUTH_URL` | yes | Base URL of the authentication endpoints, usually the public URL. |
| `ADMIN_EMAIL` | yes | Email of the single admin account, created on first start. |
| `ADMIN_PASSWORD` | yes | Initial admin password, at least 12 characters. |
| `OPENROUTER_API_KEY` | no | A single OpenRouter key for the whole instance. |
| `BUBBLECHAT_WORKER_ENABLED` | no | `false` turns off the in-process job worker (pg-boss). Default `true`. Without it scheduled jobs stop and `/healthz` answers 503. |
| `POSTGRES_PASSWORD` | compose only | Password of the compose Postgres (default `bubblechat`). URL-safe characters only, since it is part of `DATABASE_URL`. |
| `POSTGRES_PORT`, `APP_PORT` | compose only | Host ports for Postgres (default `55432`, loopback only) and the app (default `3000`). |

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Development server. |
| `pnpm typecheck` | TypeScript (app and widget). |
| `pnpm lint` | Oxlint; warnings fail. |
| `pnpm test` | Unit and integration tests. Integration tests need Postgres (`pnpm db:up`). |
| `pnpm test:unit`, `pnpm test:integration` | One project only. |
| `pnpm build` | Production build of the app (`.next/standalone`). |
| `pnpm build:widget` | Builds `public/widget.js` and fails if it exceeds 40 KB gzip. |
| `pnpm validate` | Everything CI runs: typecheck, lint, tests, build and widget build with its budget. |
| `pnpm db:generate --name <owner>_<description>` | Generates the next migration from the `schema.ts` files (see below). |
| `pnpm db:up` | Start the compose Postgres. Every checkout of the repository shares it (compose project `bubblechat`); stop it with `docker compose stop db` only when nobody else is using it. |

Integration tests connect to the server in `TEST_DATABASE_URL` (default `postgres://bubblechat:bubblechat@127.0.0.1:55432/postgres`), create a fresh database for each run and drop it at the end, so runs never share state or touch development data. Inside a test, read that run's database URL with `inject("testDatabaseUrl")`.

## Database migrations

Each owner (`platform` or a core) declares its tables in its own `schema.ts`, with its table prefix (`plt_` for the platform). After changing one, generate the migration and commit it:

```sh
pnpm db:generate --name platform_add_something            # drizzle/NNNN_platform_add_something.sql
pnpm db:generate --custom --name platform_something_sql   # empty file for hand-written SQL
```

Name every migration `<owner>_<description>` and keep it to that owner's tables. Migrations are immutable once merged; the journal in `drizzle/meta/` keeps their order. The server applies pending migrations on start, under a Postgres advisory lock, so several instances starting together apply each one once.

## Health check

`GET /healthz` answers `200 {"status":"ok"}` when the database responds and the job worker has beaten in the last 3 minutes, and `503` with `{"status":"error","checks":{"database":"ok"|"fail","worker":"ok"|"stale"|"fail"}}` otherwise.

## Docker

```sh
cp .env.example .env     # fill in the secrets
docker compose up --build
```

The image (`Dockerfile`) runs the Next.js standalone server as the unprivileged `node` user on port 3000. Change `POSTGRES_PASSWORD` for any deployment reachable by others.

## Project layout

The code is organised by domain ("cores") with guarded boundaries:

- `src/cores/` — one folder per core; others use only its `index.ts`.
- `src/platform/` — shared infrastructure (configuration, database, jobs, events…); never imports a core.
- `src/app/` — Next.js: panel, widget API and other surfaces; composition only.
- `src/ui/` — panel UI components.
- `src/styles/` — design tokens (`tokens.css`, the single source of design values) and fonts.
- `widget/` — the embeddable widget (Preact, built to `public/widget.js`).
- `docs/decisions/` — architecture decision records (in Spanish).

## Security

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## License

[GNU Affero General Public License v3.0](LICENSE). If you run a modified version as a network service, you must offer its source code to its users.