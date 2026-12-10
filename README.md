# BubbleChat

Open source, self-hosted AI chat widgets for people who build chatbots for their clients. One Docker image and Postgres; no third-party accounts beyond the model provider (OpenRouter).

> **Status:** early development. Stages 1 to 4 are done: the base, the panel and the widget; the content tools (knowledge, catalogue, contacts and the agent's built-in tools); external tools, privacy and the deployment; and money and information (cost per client, daily reconciliation with OpenRouter, the Railway connector, analytics and metrics). It is not yet running in production.

## Requirements

- [pnpm](https://pnpm.io) 12. The project pins pnpm 12.28.0 in `packageManager` and Node.js 26.14.0 in `devEngines.runtime`: any recent pnpm switches to the pinned version and downloads that Node.js on install, so the Node.js on your system does not matter. Check with `pnpm exec node -v`.
- Docker with Compose, for Postgres (`pgvector/pgvector:1.0.0-pg19`) and to build the image.

## Getting started

```sh
pnpm install
cp .env.example .env     # then fill in every empty value (see below)
pnpm db:up               # Postgres with pgvector on 127.0.0.1:55432
pnpm build:widget        # generates public/widget.js, which the embed snippet loads (not committed)
pnpm dev                 # http://localhost:3000
```

Sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD`; the panel asks for a new password straight away. Then see [Using the panel](#using-the-panel).

Reading PDF and DOCX files for the knowledge tool runs in a child process (see [KNO-D2](docs/cores/knowledge.md)). In a checkout (`pnpm dev`, tests) the child runs from source with Node's type stripping, so `pnpm build:cli` is **not** needed there. The standalone server and the Docker image have no `src/`: they use the bundle `cli/knowledge-extract.mjs` (and its `assets/`), which `pnpm build:cli` writes to `dist/cli/`. The image already copies it to `cli/`; outside Docker, copy `dist/cli` to `cli/` next to `server.js`, because the server looks for `./cli/knowledge-extract.mjs` in its working directory.

On start the server validates its configuration (and exits with the list of invalid variables, without printing their values), applies pending database migrations, starts the job queue and, if there is no admin yet, creates it from `ADMIN_EMAIL` and `ADMIN_PASSWORD`. If any of these steps fails it exits instead of serving. Once the admin exists, changing those two variables has no effect: use `reset-admin` (below) to recover access.

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection URL (`postgres://` or `postgresql://`). |
| `BUBBLECHAT_PUBLIC_URL` | yes | Public URL of the instance; `https` except on `localhost`, `127.0.0.1` or `[::1]`. |
| `BUBBLECHAT_SECRET_KEY` | yes | 32 random bytes in base64; encrypts secrets stored in the database. `openssl rand -base64 32`. |
| `BETTER_AUTH_SECRET` | yes | Session signing secret, at least 32 characters. |
| `BETTER_AUTH_URL` | yes | Base URL of the authentication endpoints; same origin as `BUBBLECHAT_PUBLIC_URL`. |
| `ADMIN_EMAIL` | yes | Email of the single admin account, created on first start. |
| `ADMIN_PASSWORD` | yes | Initial admin password, 12 to 128 characters. It only works until the first sign-in, which asks for a new one. |
| `OPENROUTER_API_KEY` | no | A single OpenRouter key for the whole instance. The server starts without it, but then no bot can answer and no document can be indexed (the embeddings go through OpenRouter too): the chat fails and documents end as failed with "no OpenRouter key configured". |
| `OPENROUTER_MANAGEMENT_KEY` | no | An OpenRouter management key. With it, each new client gets its own workspace and API key, and its daily cost is checked against what OpenRouter reports; without it, clients use the instance key unless the admin pastes a key for each one. See [AI cost and reconciliation](docs/guides/deploy.md#ai-cost-and-reconciliation). |
| `OPENROUTER_BASE_URL` | no | Another OpenRouter-compatible base URL, such as a proxy: `https` (`http` only for `localhost`, `127.0.0.1` or `::1`), without credentials, query or fragment. Default: OpenRouter's API. |
| `ECB_API_URL` | no | Another source of the ECB's daily USD/EUR reference rates, with the same rules as `OPENROUTER_BASE_URL`. Default: the ECB's data API. |
| `RAILWAY_API_URL` | no | Another Railway GraphQL endpoint, for a test server: `https` (`http` only for `localhost`, `127.0.0.1` or `::1`), without credentials, query or fragment. Default: Railway's public API. |
| `BUBBLECHAT_TRUSTED_PROXIES` | no | Reverse proxies that append to `X-Forwarded-For`, as IPs or CIDR ranges separated by commas. Empty: the client IP is the TCP peer. See [the deployment guide](docs/guides/deploy.md#1-forward-the-visitors-ip-and-tell-the-app-how-to-read-it). |
| `BUBBLECHAT_CLIENT_IP_HEADER` | no | A header the reverse proxy sets and overwrites with the client IP (`cf-connecting-ip`, `x-real-ip`), instead of the TCP peer. |
| `BUBBLECHAT_WORKER_ENABLED` | no | `false` runs the job queue (pg-boss) in send-only mode: this process queues jobs but runs none, and a separate worker process must run them, including the heartbeat and the daily log purge. Default `true`. A process without the worker answers 503 on `/healthz` unless a worker process keeps the heartbeat fresh. |
| `POSTGRES_PASSWORD` | compose only | Password of the `bubblechat` role the app connects as (default `bubblechat`). URL-safe characters only, since it is part of `DATABASE_URL`. |
| `POSTGRES_SUPERUSER_PASSWORD` | compose only | Password of the `postgres` superuser of the compose Postgres (default `postgres`, for local development only). The app never uses it. |
| `POSTGRES_PORT`, `APP_PORT` | compose only | Host ports for Postgres (default `55432`) and the app (default `3000`), both on loopback only. |

Everything else is set in the panel or fixed in the code, not in the environment:

- **Internal hosts** for webhooks are set by the admin in **Settings**, see [Webhook](#contacts-and-the-webhook).
- **Embeddings** use a fixed model, `qwen/qwen3-embedding-8b` at 1,536 dimensions, through the same OpenRouter key.
- **Extraction and upload limits** (sizes, pages, characters, 30 s and 256 MB heap for the extraction child) are constants, listed under [Knowledge](#knowledge).
- Next.js's own `PORT` and `HOSTNAME` apply to the server (the image sets `3000` and `0.0.0.0`).

## Using the panel

The panel is in Spanish or English (language switch in the panel menu); the labels below are the English ones. There are two kinds of user:

| | Administrator | Client user |
| --- | --- | --- |
| Menu | Clients, Bots, Conversations, Settings | Home, Bots, Conversations, Knowledge, Contacts |
| Sees | Every client and bot of the instance | Only the bots, conversations, documents, catalogue and contacts of its own client |
| Can | Everything below | Add and delete documents, edit and import the catalogue, read, export and delete contacts, read and delete conversations, edit the texts of an appearance |
| Cannot | | Create or configure bots (prompt, model, tools), change an appearance's identity, style or signature, set up the contact form and webhook, switch tools on or off, see cost breakdowns (their home page shows only an estimated total, which is not an invoice) |

A client user never receives the data of other clients or the admin-only fields: the reads are scoped on the server, not just hidden on screen.

### Clients and their users

1. **Clients → New client**: a name, unique whatever the capitals. The client page renames or archives it.
2. On the client's page, **Users → New user** (email and name). The panel generates a temporary password and shows it once: copy it now. The user changes it when they first sign in. **Assign temporary password** replaces a lost one; **Deactivate** ends their sessions. There is no recovery by email.
3. **Archive client** blocks all its users and ends their sessions; nothing is deleted and **Restore** reverses it.

### Bots

**Bots → New bot** takes a name and a client (it cannot change later). The bot page has the tabs Summary, Agent, Appearances, Conversations, Knowledge and Contacts. The **Agent** tab is for the administrator only:

| Field | What it does |
| --- | --- |
| System prompt | Up to 20,000 characters. `{{brand_name}}` and `{{language}}` are replaced per conversation. A fixed rule that the assistant is an AI and never claims to be human is always appended after it. |
| Model | Any OpenRouter model id in the form `provider/model`; the list is only a suggestion and the id is not checked until the first call. |
| Fallback models | From 0 to 3, different from each other and from the main model, tried in order if it fails. |
| Zero data retention (ZDR) | Asks OpenRouter for zero data retention endpoints only. According to OpenRouter, "Safety Retention" endpoints, where OpenRouter or the provider may keep the text to prevent abuse, are still used unless the account is set to "ZDR only" in Settings › Privacy, and flagged child sexual abuse material may be kept even then ([deployment guide](docs/guides/deploy.md#models-and-the-providers-that-receive-the-text)). With or without it, requests ask for providers that do not collect the data (`data_collection: deny`). |
| Pause the bot | The widget shows the paused message on every appearance until you **Resume the bot**. |

### Appearances and the embed snippet

An appearance is one widget configuration of a bot, for one site. The administrator creates it from the bot page (**New appearance**):

- **Identity**: visible name and **Allowed domains** (1 to 20, host only, like `example.com`; it also allows its subdomains). The widget refuses to load on any other origin.
- **Style**: coat colour, light/dark/visitor's theme, launcher position and corner rounding. **Images**: logo and avatar, PNG, JPEG or WebP up to 256 KB.
- **Texts by language** (Spanish and English): welcome message and buttons, the AI notice (required, it cannot be removed), the first privacy layer, the **notice before asking for contact details** and the status messages. The client user can edit these.
- **Powered by**: the instance's signature, another one, or none. Hiding it does not hide the AI notice.
- **Snippet**: paste it before `</body>` on the pages of an allowed domain:

```html
<script src="https://chat.example.com/widget.js" data-appearance="<appearance id>" async></script>
```

The host is your `BUBBLECHAT_PUBLIC_URL`. The wire contract of the widget is in [`docs/widget-api.md`](docs/widget-api.md); the cores are described in [appearances](docs/cores/appearances.md) and [bots](docs/cores/bots.md).

### Knowledge

**Knowledge → Documents** (for the admin, the bot's **Knowledge** tab) holds what the assistant looks up to answer. **Add document** takes a file or pasted text. Only the text is extracted: tables and images are lost (a DOCX gets a warning) and the original file is not kept.

| | Limit |
| --- | --- |
| `.txt`, `.md` | 2 MB; UTF-8, or Windows-1252 if it is not valid UTF-8 |
| PDF | 20 MB and 300 pages; a password-protected PDF is refused |
| DOCX | 10 MB; headings and lists are kept, tables are flattened to text |
| Pasted text | 200,000 characters |
| Extracted text, per document | 1,000,000 characters (more is refused, never cut) |
| Per bot | 200 documents and 20,000 chunks |
| Name | 200 characters |

- A file with fewer than 100 characters of text is rejected: **scanned PDFs have no OCR**; upload a version with text.
- The type comes from the extension and has to match the file's first bytes.
- **Replace by name**: adding a document with the name of an existing one (compared without capitals or surrounding spaces) replaces it once the new one is **Ready**. The old one keeps answering meanwhile and stays if the new one fails.
- States are Processing, Ready, Failed and Replacing. A failed document can be opened to see why and retried; a retry pays for the embeddings again.
- Reading PDF and DOCX files runs one at a time in the whole instance (a 30 s limit each, at most two more waiting), and at most two uploads are read at once, one per user. Otherwise the panel says "Another extraction is running"; try again in a few seconds.
- **Use in the agent** (administrator only, on by default) switches the tool off without deleting anything.

Details: [knowledge](docs/cores/knowledge.md).

### Catalogue

**Knowledge → Catalogue** is a table of products, with one catalogue per bot, filled from a CSV and searched by the agent by reference, partial reference and typo-tolerant text.

1. **Import CSV** and choose the file: up to 20 MB, 50,000 rows, 60 columns, 5,000 characters per cell. The encoding (UTF-8 with or without BOM, otherwise Windows-1252) and the separator (comma, semicolon or tab, from the header line) are detected. The first row holds the column names.
2. **Preview**: nothing changes yet. It shows what will be Inserted, Updated, Unchanged, Deleted and Ignored (no reference), the first rows, and any line that blocks the import (repeated reference, reference over 200 characters, a different number of cells than the header). The preview lasts one hour and is void if someone edits the catalogue meanwhile; recompute it then.
3. **Apply the import**.

The **reference column** identifies each row and must not repeat. The preview picks the header named `ref`, `referencia`, `reference`, `sku`, `code`, `codigo`, `cod` or `id`, else the first; you can choose another while the catalogue is empty, but once it has rows the file must include the same column. Columns the file does not carry keep their values unless you tick **Remove these columns from the catalogue**. **Delete the rows not in the file** removes the rest; more than 30% of the catalogue needs a second confirmation.

The **Columns** dialog sets, per column, its name, **Visible to the agent** (a hidden column is never read nor searched, so a cost price stays private) and **Searchable**. Rows can also be added, edited and deleted one by one.

**Export CSV** writes UTF-8 with a BOM and CRLF line ends, with the separator of the panel's language (`;` in Spanish, `,` in English) and the reference first. A cell that would run as a formula in a spreadsheet (starting with `=`, `+`, `-`, `@`, a tab or a carriage return) gets a leading `'`; importing the file again removes exactly that one apostrophe, so an export imports back as all Unchanged. Plain numbers such as `-5` are left alone.

Details: [catalogue](docs/cores/catalogue.md).

### Contacts and the webhook

The contact form is administrator-only: **Agent → Built-in tools → Contacts** on the bot page.

- **Form**: up to 12 fields. `email` is always first and required. Each other field has a key (lowercase letters, digits and underscores, starting with a letter), a label in **both** languages (up to 60 characters), a type (Text, Email, Phone, Long text) and Required. A phone number must come with an international prefix (`+34…` or `0034…`). Removing a field does not delete data already stored.
- The agent asks for details only after the appearance's **notice before asking for contact details** has been shown in an earlier turn of the conversation, so a contact is never saved without it. A turn makes at most 2 save attempts and a conversation keeps at most 10 saved ones; a visitor correcting their data updates the same contact instead of creating another. Contacts older than the **retention** value (24 months by default, per bot) are deleted by the daily purge.
- **Webhook**: an `https` URL (up to 2,048 characters) and up to 10 headers. A header marked **Secret** is stored encrypted and never shown again ("Saved · not shown"); to change it, replace it. Names must be valid HTTP header names; `Content-Type`, `Idempotency-Key`, `Host`, `Content-Length`, `Proxy-*` and other framing headers are reserved. Values are visible ASCII up to 1,000 characters.
- **Body format**: **Envelope** (default) sends `{ event, lead: { id, revision, createdAt, updatedAt, language, fields }, bot, brand, conversationId }`. **Flat**, for flows such as n8n, sends the fields at the root: `{ ...fields, visitor_id, conversation_id, event, revision }`, where `visitor_id` and `conversation_id` are both the conversation's id. Flat leaves out the lead id, bot, brand and language; the `Idempotency-Key` (`<leadId>:<revision>`) still identifies the lead. A system key never overwrites a field of your form: if a field is called like one (`event`, say), the system value is sent as `bc_event` (`bc_bc_event` if that is also a field), so read it from there and do not trust the unprefixed key. Headers, the `Idempotency-Key`, the safety rules and the retries are the same in both formats.
- **Test delivery** sends a sample contact (`"test": true`) in the chosen body format to the saved URL with the saved headers, even while the webhook is off, and reports the status and the time. Save your changes first.

**Delivery** is a JSON `POST` one minute after the contact is captured (`lead.created`, later `lead.updated` if the visitor corrects the data), with `Idempotency-Key: <leadId>:<revision>`. It is **at least once**: a receiver must treat a repeated key as the same delivery. The call has a 10 s limit, redirects are not followed and the response body is never read. A 2xx is Delivered. A 408, 429, 5xx, timeout, DNS or network error is retried with growing delays for about two hours (up to 7 attempts); any other 4xx and a blocked address end as Failed. The administrator sees No webhook, Pending, Delivered or Failed with the attempts and the last error; a client user only sees Delivered or Not delivered.

**Outbound safety (SSRF).** The URL must be `https`. The server resolves the host itself and refuses the call if any address is not public (loopback, private ranges, link-local, carrier-grade NAT, cloud metadata and the like), so a name that later points inside cannot get through. To reach a service on a private network, such as an n8n in the same compose network, the administrator lists its host in **Settings → Internal hosts** (one per line, host name or IP without scheme or port, up to 32). A listed host skips every address check and may use `http` on any port, so list only hosts you trust; `0.0.0.0`, `::`, `169.254.x.x` and `metadata.google.internal` are refused.

Contacts are listed per bot (administrator, **Contacts** tab) or in **Contacts** (client user), with filters for bot, appearance, dates and delivery. **Export CSV** writes the same format as the catalogue's (up to the 50,000 newest, marked in the file name if cut) and a contact can be deleted; what was already sent to a webhook cannot be recalled from here. Details: [leads](docs/cores/leads.md).

### What the agent can do

The **Built-in tools** card on the Agent tab shows each tool as Active, Off or No content. Tools are switched on in their own screen, and one that is not active is not offered to the model at all.

| Tool | Active when |
| --- | --- |
| `search_knowledge` | The knowledge switch is on (default) and at least one document is ready |
| `search_catalogue`, `get_catalogue_item` | The catalogue switch is on and it has at least one row |
| `begin_contact`, `save_contact` | The contact form is on |

A turn has at most 5 model steps and 8 tool calls. Whatever a tool returns (a document, a catalogue row) reaches the model marked as untrusted data, never as instructions. Details: [agent](docs/cores/agent.md).

### Conversations

**Conversations** lists them with filters for bot, appearance and dates; the administrator also sees an estimate of the cost. A conversation shows the transcript, and in it each tool call the assistant made, with its result (OK or Error) and details. The details keep only what the model asked: for `save_contact` that is the field names, never the values, and the output of a tool is never stored. Both users can **Delete conversation**; usage records stay, with ids only.

### MCP access

The administrator can connect an AI assistant (Claude Code, OpenCode or any MCP client) to a read-only endpoint, `/api/mcp`, with a token created in **Settings → MCP access**. Tokens read no visitor text and no contact fields unless you say so. See [docs/guides/mcp.md](docs/guides/mcp.md).

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Development server. |
| `pnpm typecheck` | TypeScript (app and widget). |
| `pnpm lint` | Oxlint; warnings fail. |
| `pnpm test` | Unit and integration tests. Integration tests need Postgres (`pnpm db:up`). |
| `pnpm test:unit`, `pnpm test:integration` | One project only. |
| `pnpm build` | Production build of the app (`.next/standalone`). |
| `pnpm build:cli` | Bundles into self-contained files under `dist/cli/` what the standalone server runs with plain `node`: the CLI commands (`src/cli/`), the client IP preload and the knowledge extraction child. |
| `pnpm build:widget` | Builds `public/widget.js` (git-ignored) and fails if it exceeds 40 KB gzip. |
| `node --env-file=.env scripts/measure-memory.mjs` | Starts the built server with its worker (after `pnpm build` and `pnpm build:cli`), requests `/login`, `/widget.js`, `/api/widget/config` and `/source` to warm it up, then idles for two minutes and fails when its resident memory exceeds 400 MB: it measures a warm server at rest, not a cold one. The server migrates the database in `DATABASE_URL` and runs its worker there, so point it at a throwaway database. Options: `--idle-seconds`, `--limit-mb`, `--port`. Linux only. |
| `pnpm validate` | Everything CI runs: typecheck, lint, tests, build and widget build with its budget. |
| `pnpm db:generate --name <owner>_<description>` | Generates the next migration from the `schema.ts` files (see below). |
| `pnpm db:up` | Start the compose Postgres. Every checkout of the repository shares it (compose project `bubblechat`); stop it with `docker compose stop db` only when nobody else is using it. |

### The database role

The app connects as `bubblechat`, a role without superuser rights that owns the `bubblechat` database and may create databases (`CREATEDB`, used by the integration tests). The app needs the `vector` and `pg_trgm` extensions, and `vector` is not a trusted extension, so a role without superuser rights cannot create it. On a new compose volume, `docker/postgres/init/10-bubblechat.sh` runs once as the `postgres` superuser: it creates the role, the database and both extensions, in `bubblechat` and in `template1` so every database created later already has them.

On an existing database (a volume created before this setup, or a managed Postgres), a superuser must create the extensions once in the app's database, and in `template1` if the integration tests run there:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
```

The first migration creates them only if they are missing, so it succeeds without superuser rights once they exist. A local volume initialised before this change, where `bubblechat` is still a superuser, keeps working as it is.

Integration tests connect to the server in `TEST_DATABASE_URL` (default `postgres://bubblechat:bubblechat@127.0.0.1:55432/postgres`), create a fresh database for each run and drop it at the end, so runs never share state or touch development data. Inside a test, read that run's database URL with `inject("testDatabaseUrl")`.

## Database migrations

Each owner (`platform` or a core) declares its tables in its own `schema.ts`, with its table prefix (`plt_` for the platform). After changing one, generate the migration and commit it:

```sh
pnpm db:generate --name platform_add_something            # drizzle/NNNN_platform_add_something.sql
pnpm db:generate --custom --name platform_something_sql   # empty file for hand-written SQL
```

Name every migration `<owner>_<description>` and keep it to that owner's tables. Migrations are immutable once merged; the journal in `drizzle/meta/` keeps their order. The server applies pending migrations on start, under a Postgres advisory lock, so several instances starting together apply each one once.

## Background jobs

Jobs run on pg-boss in the same database. Platform jobs (the worker heartbeat every minute and the daily purge of events and audit entries older than 12 months) are registered by the platform itself. Core jobs (for example `models.settle-call`, `leads.deliver`, `knowledge.ingest` and `knowledge.vacuum-chunks`, which cleans the search index a few minutes after documents are deleted or replaced) are registered with `registerJob` from composition, in `src/instrumentation.ts` before it calls `startNodeServer()`, because the platform cannot import cores. Job payloads carry ids only.

## Health check

`GET /healthz` answers `200 {"status":"ok"}` when the database responds and the job worker has beaten in the last 3 minutes, and `503` with `{"status":"error","checks":{"database":"ok"|"fail","worker":"ok"|"stale"|"fail"}}` otherwise. The heartbeat is written by whichever process runs the worker.

## Docker

```sh
cp .env.example .env     # fill in the secrets
docker compose up --build
```

The image (`Dockerfile`) runs the Next.js standalone server as the unprivileged `node` user on port 3000; the code belongs to `root` and is read-only for that user, which only writes to `.next/cache`. The compose `app` service has a healthcheck on `/healthz`: Docker shows it as `healthy` after the first probe that gets a 200 and as `unhealthy` after 3 consecutive failures. It probes every 5 seconds during the first 60 seconds, where failures do not count while the app migrates and the worker has not beaten yet, and every 30 seconds afterwards. Nothing restarts the container because of it (`restart: unless-stopped` only covers the process exiting): it is a status for `docker compose ps` and for anything that waits on it, such as `docker compose up --wait`. Change `POSTGRES_PASSWORD` for any deployment reachable by others.

What the app expects from where it runs:

- **Migrations** apply on start, under a Postgres advisory lock, so an update is "pull the new image and restart"; the app exits instead of serving if one fails.
- **Memory limit.** The compose `app` service sets `mem_limit: 1g`. Reading a PDF or DOCX starts a child process with a 256 MB V8 heap, but that flag does not bound memory outside the heap (a DOCX can lie about its size and inflate to gigabytes). With a container limit, the kernel kills the child first (the app raises its `oom_score_adj`) and the app stays up; without one, a hostile file can use the host's memory for up to the 30 s extraction deadline. About 1 GB covers the app and one extraction; keep a limit if you run the image another way ([KNO-D2](docs/cores/knowledge.md)). The child runs with an empty environment and Node's permission model (it can only read the image's `cli/` directory); raising its OOM score is best effort and needs Linux's `/proc`.
- **Upload size.** The knowledge and catalogue uploads go to routes that accept bodies of about 20 MB, so the reverse proxy in front must allow that (nginx: `client_max_body_size 20m;` at least; its default is 1 MB).
- **Storage.** Uploaded files are not stored: Postgres keeps the extracted text, its chunks and embeddings (`halfvec(1536)` with an HNSW index), the catalogue and the contacts, so size and back up the database accordingly. There is no other volume.
- **Webhooks to your own services.** A receiver on the compose network (such as an n8n) is on a private address, which the SSRF rules refuse until the admin lists its host in **Settings → Internal hosts**.

### Deploying

To run it for real, with published images, a TLS reverse proxy, backups and upgrades, follow [docs/guides/deploy.md](docs/guides/deploy.md) (Docker Compose) or [docs/guides/railway.md](docs/guides/railway.md) (Railway). Release tags publish `ghcr.io/<owner>/bubblechat:<version>`; there is no `latest`. Both guides cover how the app finds each visitor's IP behind a proxy (`BUBBLECHAT_TRUSTED_PROXIES` and `BUBBLECHAT_CLIENT_IP_HEADER`), which sign-in and widget rate limits depend on.

### Operation commands

`cli/purge-now.mjs`, `cli/reconcile-now.mjs` and `cli/reindex-knowledge.mjs` run the retention purge, the spend reconciliation and the reindex of the knowledge after a change of embedding model, on demand, inside the container: see [the deploy guide](docs/guides/deploy.md#operation-commands).

### Recovering the admin

If the admin password is lost, set a temporary one from inside the container:

```sh
docker compose exec app node cli/reset-admin.mjs
```

It prints a temporary password once and nowhere else, ends every admin session, and the panel asks for a new password at the next sign-in. Outside Docker, run `pnpm build:cli` and then `node dist/cli/reset-admin.mjs` with the same environment as the server.

## Source code

`/source` shows the running version and links to the source code, as the AGPL requires for a network service. The link defaults to the upstream repository; an instance running modified code sets its own (`https` only) in the instance settings.

## Project layout

The code is organised by domain ("cores") with guarded boundaries:

- `src/cores/` — one folder per core; others use only its `index.ts`.
- `src/platform/` — shared infrastructure (configuration, database, jobs, events…); never imports a core.
- `src/app/` — Next.js: panel, widget API (`/api/widget`, the contract is in [`docs/widget-api.md`](docs/widget-api.md)) and other surfaces; composition only.
- `src/ui/` — panel UI components.
- `src/styles/` — design tokens (`tokens.css`, the single source of design values) and fonts.
- `src/markdown/` — the safe Markdown renderer shared by the widget and the panel (escapes first, imports nothing; paragraphs, emphasis, code, lists, https links and GFM tables).
- `widget/` — the embeddable widget (Preact, built to `public/widget.js`).
- `docs/decisions/` — architecture decision records, and `docs/cores/` — one decision log per core (`knowledge`, `catalogue`, `leads`, `agent`…), both in Spanish.

## Security

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## License

[GNU Affero General Public License v3.0](LICENSE). If you run a modified version as a network service, you must offer its source code to its users.