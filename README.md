# BubbleChat

Open source, self-hosted AI chat widgets for people who build chatbots for their clients. One Docker image and Postgres; no third-party accounts beyond the model provider (OpenRouter).

> **Status:** 1.0.0 is the first release. See the [changelog](CHANGELOG.md).

## What it does

One instance serves an operator (an agency or a freelancer), who is its only administrator, and the operator's clients, each with their own bots and users.

- **Embeddable widget.** One script tag, Spanish and English, streamed answers, always labelled as AI, one or more appearances per bot with their allowed domains.
- **Panel** for the administrator and for the client's users, in Spanish or English, light or dark, with the instance's own name, accent and logo.
- **Content the agent works with:** documents (text, Markdown, PDF, DOCX), a product catalogue imported from CSV and a contact form delivered by webhook.
- **External tools:** the administrator's own webhooks and MCP servers.
- **Control:** an optional monthly spend cap per bot, rate limits, retention periods, and search, export and erasure of one person's data.
- **Money:** AI cost per client reconciled daily with OpenRouter, optional Railway infrastructure cost, and a monthly figure with fee and margin.
- **Information:** metrics, and optional AI analysis of conversations with the questions the bot could not answer.
- **Operation:** a read-only MCP endpoint for the administrator, command line tools and a health check.

Legal templates for operators and clients (in Spanish, not legal advice) are in [`docs/legal`](docs/legal/README.md).

## Requirements

To run an instance:

- Docker with Compose, or a platform that runs a container image such as [Railway](docs/guides/railway.md). The published image is linux/amd64 only; on arm64 build it from source.
- Postgres with the `vector` and `pg_trgm` extensions. The compose file and the Railway guide use `pgvector/pgvector:1.0.0-pg19`.
- A public `https` address behind a reverse proxy (not needed on `localhost`).
- An [OpenRouter](https://openrouter.ai) key. The app starts without one, but no bot can answer.
- One app instance: the widget's rate limits are kept in memory.

To work on the code, see [Development](#development).

## Installation

### Docker Compose, building from source

**If anyone but you will reach the instance, set `POSTGRES_PASSWORD` and `POSTGRES_SUPERUSER_PASSWORD` in `.env` before the first start**: the defaults are for local use, and both only take effect on an empty volume.

Replace `<version>` with the latest of the [releases](https://github.com/jorgehn98/bubblechat/releases), without the `v`.

```sh
git clone https://github.com/jorgehn98/bubblechat.git
cd bubblechat
git checkout "v<version>"
cp .env.example .env     # fill in every empty value, see Configuration
docker compose up -d --build
```

The panel is on `http://localhost:3000` (published on loopback only). Sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD`; it asks for a new password straight away. Then see [Using the panel](#using-the-panel).

### The published image

Release tags publish `ghcr.io/jorgehn98/bubblechat:<version>` (`:1.0.0` for tag `v1.0.0`; a fork publishes under its own owner). There is no `latest`: always name a version, ideally with its digest. To run it, keep the same checkout, add the `docker-compose.prod.yml` override from [the deployment guide](docs/guides/deploy.md#using-the-published-image-instead-of-building), set `POSTGRES_PASSWORD` and `POSTGRES_SUPERUSER_PASSWORD` in `.env` **before the first start** to your own random values, not the development defaults that `.env.example` ships with (both only take effect on an empty volume; the override refuses to start without them, but it cannot tell a default from a secret) and then, with the same `<version>`:

```sh
export BUBBLECHAT_IMAGE="ghcr.io/jorgehn98/bubblechat:<version>"
docker compose -f docker-compose.yml -f docker-compose.prod.yml pull app
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --no-build
```

For a real deployment follow [docs/guides/deploy.md](docs/guides/deploy.md) (Docker Compose: TLS reverse proxy, secrets, backups, upgrades) or [docs/guides/railway.md](docs/guides/railway.md) (Railway). Both cover how the app finds each visitor's IP behind a proxy (`BUBBLECHAT_TRUSTED_PROXIES` and `BUBBLECHAT_CLIENT_IP_HEADER`), which sign-in and widget rate limits depend on.

On start the server validates its configuration (and exits with the list of invalid variables, without printing their values), applies pending database migrations, starts the job queue and, if there is no admin yet, creates it from `ADMIN_EMAIL` and `ADMIN_PASSWORD`. If any of these steps fails it exits instead of serving. Once the admin exists, changing those two variables has no effect: use [`reset-admin`](#recovering-the-admin) to recover access.

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection URL (`postgres://` or `postgresql://`). |
| `DATABASE_POOL_MAX` | no | Connections of the app's own Postgres pool. Default `10`, a whole number from `1` to `200`. A busy site (tens or hundreds of visitors at once) may need more. The job queue opens its own connections besides (10 by default), and the total must stay under Postgres's `max_connections` (100 by default): see [the deployment guide](docs/guides/deploy.md). |
| `BUBBLECHAT_PUBLIC_URL` | yes | Public URL of the instance; `https` except on `localhost`, `127.0.0.1` or `[::1]`. |
| `BUBBLECHAT_SECRET_KEY` | yes | 32 random bytes in base64; encrypts secrets stored in the database. `openssl rand -base64 32`. |
| `BETTER_AUTH_SECRET` | yes | Session signing secret, at least 32 characters. |
| `BETTER_AUTH_URL` | yes | Base URL of the authentication endpoints; same origin as `BUBBLECHAT_PUBLIC_URL`. |
| `ADMIN_EMAIL` | yes | Email of the single admin account, created on first start. |
| `ADMIN_PASSWORD` | yes | Initial admin password, 12 to 128 characters. Use letters and digits only (`openssl rand -hex 16`): `$`, `#` and quotes have a special meaning in `.env`. It only works until the first sign-in, which asks for a new one. |
| `OPENROUTER_API_KEY` | no | A single OpenRouter key for the whole instance. The server starts without it, but then no bot can answer and no document can be indexed (the embeddings go through OpenRouter too): the chat fails and documents end as failed with "no OpenRouter key configured". |
| `OPENROUTER_MANAGEMENT_KEY` | no | An OpenRouter management key. With it, each new client gets its own workspace and API key, and its daily cost is checked against what OpenRouter reports; without it, clients use the instance key unless the admin pastes a key for each one. See [AI cost and reconciliation](docs/guides/deploy.md#ai-cost-and-reconciliation). |
| `OPENROUTER_WORKSPACE_ID` | no | The id of one existing OpenRouter workspace. With the management key, every new client gets its own API key inside it instead of a workspace of its own, so the management key needs no access to workspaces. See [AI cost and reconciliation](docs/guides/deploy.md#ai-cost-and-reconciliation). |
| `OPENROUTER_BASE_URL` | no | Another OpenRouter-compatible base URL, such as a proxy: `https` (`http` only for `localhost`, `127.0.0.1` or `::1`), without credentials, query or fragment. Default: OpenRouter's API. |
| `ECB_API_URL` | no | Another source of the ECB's daily USD/EUR reference rates, with the same rules as `OPENROUTER_BASE_URL`. Default: the ECB's data API. |
| `RAILWAY_API_URL` | no | Another Railway GraphQL endpoint, for a test server: `https` (`http` only for `localhost`, `127.0.0.1` or `::1`), without credentials, query or fragment. Default: Railway's public API. |
| `BUBBLECHAT_TRUSTED_PROXIES` | no | Reverse proxies that append to `X-Forwarded-For`, as IPs or CIDR ranges separated by commas. Empty: the client IP is the TCP peer. See [the deployment guide](docs/guides/deploy.md#1-forward-the-visitors-ip-and-tell-the-app-how-to-read-it). |
| `BUBBLECHAT_CLIENT_IP_HEADER` | no | A header the reverse proxy sets and overwrites with the client IP (`cf-connecting-ip`, `x-real-ip`), instead of the TCP peer. |
| `BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS` | no | Seconds a stop (`SIGTERM`) waits for the answers in progress before the app cuts what is left, storing each partial answer as incomplete. Default `120`, from `0` to `3600`. The orchestrator's grace period must be this plus 30 s (`stop_grace_period: 150s` in the compose file; `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` on Railway): see [Upgrading](docs/guides/deploy.md#upgrading). |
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
| Menu | Clients, Bots, Conversations, Privacy, Activity, Settings | Home, Bots, Conversations, Unanswered, Knowledge, Contacts, Your account |
| Sees | Every client and bot of the instance | Only the bots, conversations, documents, catalogue and contacts of its own client |
| Can | Everything below | Add and delete documents, edit and import the catalogue, read, export and delete contacts, read and delete conversations, edit the texts and images (logo and avatar) of an appearance, see unanswered questions |
| Cannot | | Create or configure bots (prompt, model, tools), change an appearance's identity, style or signature, set up the contact form and webhook, switch tools on or off, add external tools, see cost breakdowns (their home page shows only an estimated total, which is not an invoice) |

**Settings** also holds the instance's white label (panel name, accent colour, logo and default signature), the source code link and the internal hosts, with tabs for billing, Railway, analytics and MCP access.

A client user never receives the data of other clients or the admin-only fields: the reads are scoped on the server, not just hidden on screen.

### Clients and their users

1. **Clients → New client**: a name, unique whatever the capitals. The client page renames or archives it.
2. On the client's page, **Users → New user** (email and name). The panel generates a temporary password and shows it once: copy it now. The user changes it when they first sign in. **Assign temporary password** replaces a lost one; **Deactivate** ends their sessions. There is no recovery by email.
3. **Archive client** blocks all its users and ends their sessions, its bots stop answering on their websites, and its API and alerts keys are refused; nothing is deleted and **Restore** reverses it.

### Bots

**Bots → New bot** takes a name and a client (it cannot change later). The bot page has the tabs Summary, Agent, Settings, Appearances, Conversations, Knowledge and Contacts. **Agent** and **Settings** are for the administrator only. The Agent tab:

| Field | What it does |
| --- | --- |
| System prompt | Up to 200,000 characters. `{{brand_name}}` and `{{language}}` are replaced per conversation. A fixed rule that the assistant is an AI and never claims to be human is always appended after it. |
| Model | Any OpenRouter model id in the form `provider/model`; the list is only a suggestion and the id is not checked until the first call. |
| Fallback models | From 0 to 3, different from each other and from the main model, tried in order if it fails. |
| OpenRouter provider | Optional, empty by default: OpenRouter picks the provider as usual and nothing extra is sent. A provider slug as OpenRouter gives it (`deepinfra`, `deepinfra/fp4`; the link under the field opens the saved model's providers page). **Prefer it** (the default) tries that provider first and lets OpenRouter use another when it fails or does not serve the model, so the bot keeps answering; **Only this provider** never uses another, so if it is down, does not serve a fallback model, does not meet the data policy or the account's allowed providers leave it out, the turn fails with an error (OpenRouter answers 404 at once). One provider for the bot: it applies to the main model and to the fallbacks, because OpenRouter takes one provider preference per request. |
| Zero data retention (ZDR) | Asks OpenRouter for zero data retention endpoints only. According to OpenRouter, "Safety Retention" endpoints, where OpenRouter or the provider may keep the text to prevent abuse, are still used unless the account is set to "ZDR only" in Settings › Privacy, and flagged child sexual abuse material may be kept even then ([deployment guide](docs/guides/deploy.md#models-and-the-providers-that-receive-the-text)). With or without it, requests ask for providers that do not collect the data (`data_collection: deny`). |
| Picture hosts | Optional, empty by default: no pictures. One host name per line, up to 32, exact (a subdomain is another host). The widget then shows the pictures of those servers in the answers, and the assistant is told how to: it takes the URLs from the prompt, the catalogue (a column with the picture's URL) or its tools. A picture of any other host is a link. List only servers dedicated to pictures whose content the client controls: shared storage (`s3.amazonaws.com`), open redirects or an image proxy would let a manipulated answer reach somebody else's server. The list is public, in the widget's configuration. The visitor's browser asks that server directly, so it sees the visitor's IP address: say so in the site's privacy policy ([template](docs/legal/textos-privacidad-en-capas.md)), and if the site has a Content Security Policy, allow the host in `img-src`. |
| Reasoning effort | Optional. «Model default» (the default) sends nothing and the model decides; a level (`max`, `xhigh`, `high`, `medium`, `low`, `minimal`, `none`) is sent to OpenRouter as `reasoning.effort`. Not every model accepts every level; `none` turns reasoning off where the model supports it. |
| Limits | All off by default: BubbleChat puts no limit on what the model does, and only the model's own apply. Each is optional: output tokens per answer, answer timeout, tools timeout (webhooks and MCP), steps per answer, tool calls per answer, and how many of the newest messages of the conversation are sent to the model. By default the model reads the whole conversation, and OpenRouter shortens it from the middle if it does not fit. |
| Pause the bot | The widget shows the paused message on every appearance until you **Resume the bot**. |

### Appearances and the embed snippet

An appearance is one widget configuration of a bot, for one site. The administrator creates it from the bot page (**New appearance**):

- **Identity**: visible name and **Allowed domains** (at least one, host only, like `example.com`; it also allows its subdomains; IP addresses are not accepted). The site must be served over `https`. The widget refuses to load on any other origin.
- **Style** (administrator only): coat colour, light/dark/visitor's theme, launcher position, corner rounding, whether to offer remembering the conversation between tabs and visits (off by default; every session starts at 24 hours, the visitor's opt-in extends it to 30 days and stores only the session token in the browser, never messages; unticking shortens it back to 24 hours), and the optional **proactive bubble**: off by default, a message next to the launcher shown one time after a delay or after visitor inactivity (0–300 seconds).
- **Images**: logo and avatar, PNG, JPEG or WebP up to 256 KB. The client user can change these.
- **Texts by language** (Spanish and English): welcome message and buttons, the proactive bubble message, the AI notice (required, it cannot be removed), the first privacy layer, the **notice before asking for contact details**, and the status messages. The client user can edit these.
- **Powered by**: the instance's signature, another one, or none. Hiding it does not hide the AI notice.
- **Snippet**: paste it before `</body>` on the pages of an allowed domain:

```html
<script src="https://chat.example.com/widget.js" data-appearance="<appearance id>" async></script>
```

The host is your `BUBBLECHAT_PUBLIC_URL`. The widget stores nothing in the visitor's browser until they open the chat, including while showing or dismissing a proactive bubble. With conversation persistence enabled for the appearance, a visitor who ticks the opt-in control extends the session to 30 days from its start and keeps the conversation token in `localStorage`; unticking shortens it back to 24 hours and returns it to `sessionStorage`. The client's privacy policy must mention it ([texts](docs/legal/textos-privacidad-en-capas.md)).

**Try** (on a saved appearance, for the administrator and the client's users) opens the real widget with that appearance's saved colours, texts, notice and buttons, in the panel's language, and talks to the bot for real. Conversations started there are listed in **Conversations** with a **Test** label and do not count in the figures, the analysis or the unanswered questions; their model cost is real and counts in the spend and the bot's cap. A contact left there is stored with the **Test** label and sent to the webhook like any other, with `"test": true` added to its body (see [the webhook](#contacts-and-the-webhook)), so it is also the way to try the webhook. A paused bot or one at its cap shows the same message as to a visitor. The panel's own address never becomes an allowed domain: only a signed-in user who can open the appearance can use the widget from it, and only on the exact origin of `BUBBLECHAT_PUBLIC_URL`; on another domain of the same instance (a `*.up.railway.app` one next to your own, say) no conversation starts (decision [0019](docs/decisions/0019-panel-probar-widget-real.md)). The wire contract of the widget is in [`docs/widget-api.md`](docs/widget-api.md); the cores are described in [appearances](docs/cores/appearances.md) and [bots](docs/cores/bots.md).

### Knowledge

**Knowledge → Documents** (for the admin, the bot's **Knowledge** tab) holds what the assistant looks up to answer. **Add document** takes a file or pasted text. Only the text is extracted: tables and images are lost (a DOCX gets a warning) and the original file is not kept: a PDF or DOCX is stored only until its text has been read, and then deleted.

| | Limit |
| --- | --- |
| `.txt`, `.md` | 2 MB; UTF-8, or Windows-1252 if it is not valid UTF-8 |
| PDF | 20 MB and 300 pages; a password-protected PDF is refused |
| DOCX | 10 MB; headings and lists are kept, tables are flattened to text |
| Pasted text | 200,000 characters |
| Extracted text, per document | 1,000,000 characters (more is refused, never cut) |
| Per bot | No limit of documents or chunks |
| Name | 200 characters |

- A file with fewer than 100 characters of text is rejected: **scanned PDFs have no OCR**; upload a version with text.
- The type comes from the extension and has to match the file's first bytes.
- **Replace by name**: adding a document with the name of an existing one (compared without capitals or surrounding spaces) replaces it once the new one is **Ready**. The old one keeps answering meanwhile and stays if the new one fails.
- States are Queued, Processing, Ready, Failed and Replacing. A failed document can be opened to see why and retried; a retry pays for the embeddings again, except when the file itself could not be read (password protected, scanned, too many pages…): that one has no text to retry and is uploaded again.
- An hourly sweep also takes documents left in Processing with no sign of life for 30 minutes (a restart that lost the job, say): it queues them again while they have attempts left, four in all, and otherwise marks them Failed so they can be retried by hand.
- Reading PDF and DOCX files runs two at a time in the whole instance (a 30 s limit each). The rest are accepted anyway and wait their turn as **Queued** documents; the page updates itself. Each user sends one upload at a time and may have at most 20 files waiting: with a second upload at once the panel says to try again in a few seconds, and with 20 already waiting it says so and asks to retry once some have been processed. The instance as a whole has no cap.
- **Use in the agent** (administrator only, on by default) switches the tool off without deleting anything.
- **Embedding model** (administrator only): the model that turns documents and questions into vectors, `qwen/qwen3-embedding-8b` by default, with an optional OpenRouter provider (**Prefer it** or **Only this provider**, as in the Agent tab). Every model must return **1536-dimension** vectors, the size the whole instance stores. Saving runs a short test embedding with the new settings (a call like any other, in the bot's spend) and refuses a model or provider that fails or returns another size. A new model reindexes all of the bot's documents from their stored text: the panel first shows how many documents and chunks that is, a floor of the tokens and, when the test reported a price, what it comes to, and saves only when you confirm. While they are reindexed, those documents answer by keyword only. Changing only the provider reindexes nothing.
- **Reranker** (administrator only, off by default): a reranking model (for example `cohere/rerank-4-fast`) orders the 30 best candidates of the search and the best 6 of its order are used. It adds a call and some time before each answer, so measure it with real questions before leaving it on. If it fails or takes longer than 15 seconds, the search's own order is used and the activity log says so. With 6 candidates or fewer it is not called.

Details: [knowledge](docs/cores/knowledge.md).

### Catalogue

**Knowledge → Catalogue** is a table of products, with one catalogue per bot, filled from a CSV and searched by the agent by reference, partial reference and text: it leaves out the filler words of a question, weighs the rare words of the catalogue above the common ones and forgives a typo per word. A search gives the agent a page of 20 products (it can ask for more), each with its reference and the columns marked **In results**, and the agent opens a product for the rest of its columns, which come whole. With a price column the agent can filter and sort by price (“under 50”, “the cheapest”), and with a category column, by category.

1. **Import CSV** and choose the file: up to 20 MB, 60 columns, 5,000 characters per cell, and no limit of rows. The file is read as a stream and its lines are staged in the database, so the memory an import takes does not depend on the number of rows (measured: 1.5 million short rows or 100,000 long ones peak about 170 MB above an idle process; 100,000 rows preview in about 3 seconds and apply in about 6). The encoding (UTF-8 with or without BOM, otherwise Windows-1252) and the separator (comma, semicolon or tab, from the header line) are detected. The first row holds the column names.
2. **Preview**: nothing changes yet. It shows what will be Inserted, Updated, Unchanged, Deleted and Ignored (no reference), the first rows, a **Review the lines** card that pages through each list 20 lines at a time, and any line that blocks the import (repeated reference, reference over 200 characters, more cells than the header). A line with fewer cells does not block: the preview says which they are, and the columns they lack are left empty. The preview lasts one hour and is void if someone edits the catalogue meanwhile; recompute it then.
3. **Apply the import**.

The **reference column** identifies each row and must not repeat. The preview picks the header named `ref`, `referencia`, `reference`, `sku`, `code`, `codigo`, `cod` or `id`, else the first; you can choose another while the catalogue is empty, but once it has rows the file must include the same column. Columns the file does not carry keep their values unless you tick **Remove these columns from the catalogue**. **Delete the rows not in the file** removes the rest; more than 30% of the catalogue needs a second confirmation.

The **Columns** dialog sets, per column, its name, **Visible to the agent** (a hidden column is never read nor searched, so a cost price stays private), **Searchable** and **In results**, and which columns are the **Product name**, the **Price** and the **Category**. The first import proposes them from the headers, and its preview shows what it proposes (`nombre`/`name`, `precio`/`pvp`/`price` but not a cost price, `categoría`/`familia`/`category`…) and lists those three plus the brand and the stock; keep the list short, since the agent compares more products per search with fewer columns. The price is read as a number from text such as `12,50 €`, `1.234,56 € IVA incl.` or `12.50 EUR`; a row whose price cell holds no number (`Consultar`) has no price and is left out by a price filter. A role or a listed column only counts while the column is visible to the agent. For words visitors use that the catalogue does not (“ladrón” for a power strip), add a column such as **Etiquetas** with those words, visible and searchable but not in results. Catalogues imported before 1.0.6 get their roles proposed by a background job when the server starts, and their Columns dialog shows the proposal meanwhile, so saving it keeps it (decision [0021](docs/decisions/0021-catalogo-a-escala-busqueda-lista-y-papeles.md)). Rows can also be added, edited and deleted one by one.

**Export CSV** writes UTF-8 with a BOM and CRLF line ends, with the separator of the panel's language (`;` in Spanish, `,` in English) and the reference first. A cell that would run as a formula in a spreadsheet (starting with `=`, `+`, `-`, `@`, a tab or a carriage return) gets a leading `'`; importing the file again removes exactly that one apostrophe, so an export imports back as all Unchanged. Plain numbers such as `-5` are left alone.

Details: [catalogue](docs/cores/catalogue.md).

### Contacts and the webhook

The contact form is administrator-only: **Agent → Built-in tools → Contacts** on the bot page.

- **Form**: up to 12 fields. `email` is always first and required. Each other field has a key (lowercase letters, digits and underscores, starting with a letter), a label in **both** languages (up to 60 characters), a type (Text, Email, Phone, Long text) and Required. A phone number must come with an international prefix (`+34…` or `0034…`). Removing a field does not delete data already stored.
- The agent asks for details only after the appearance's **notice before asking for contact details** has been shown in an earlier turn of the conversation, so a contact is never saved without it. A turn has no save limit of its own: a conversation keeps at most 10 saved contacts, a refused attempt (a mistyped phone, say) does not use one up, and every attempt counts towards the visitor's limits on tool calls (15 per hour per conversation). A visitor correcting their data updates the same contact instead of creating another: only the details they correct change, and an optional one is removed if they ask for it. Contacts older than the **retention** value (24 months by default, per bot) are deleted by the daily purge.
- **Webhook**: an `https` URL (up to 2,048 characters) and up to 10 headers. A header marked **Secret** is stored encrypted and never shown again ("Saved · not shown"); to change it, replace it. Names must be valid HTTP header names; `Content-Type`, `Idempotency-Key`, `Host`, `Content-Length`, `Proxy-*` and other framing headers are reserved. Values are visible ASCII up to 1,000 characters.
- **Body format**: **Envelope** (default) sends `{ event, lead: { id, revision, createdAt, updatedAt, language, fields }, bot, brand, conversationId }`. **Flat**, for flows such as n8n, sends the fields at the root: `{ ...fields, visitor_id, conversation_id, event, revision }`, where `visitor_id` and `conversation_id` are both the conversation's id. Flat leaves out the lead id, bot, brand and language; the `Idempotency-Key` (`<leadId>:<revision>`) still identifies the lead. A system key never overwrites a field of your form: if a field is called like one (`event`, say), the system value is sent as `bc_event` (`bc_bc_event` if that is also a field), so read it from there and do not trust the unprefixed key. Headers, the `Idempotency-Key`, the safety rules and the retries are the same in both formats.
- **Test contacts**: a contact left in a conversation of the panel's **Try** view carries `"test": true` at the root of the body (after `event` in Envelope, after the system keys in Flat, `bc_test` if a field is called `test`), so a receiver can set it aside. A visitor's contact never has the key.
- **Test delivery** sends a sample contact (`"test": true`) in the chosen body format to the saved URL with the saved headers, even while the webhook is off, and reports the status, the time and the [minutes of work the flow says it saved](docs/guides/time-saved.md). Save your changes first.

**Delivery** is a JSON `POST` one minute after the contact is captured (`lead.created`, later `lead.updated` if the visitor corrects the data), with `Idempotency-Key: <leadId>:<revision>`. It is **at least once**: a receiver must treat a repeated key as the same delivery. The call has a 10 s limit, redirects are not followed and the response body is never read. A 2xx is Delivered. A 408, 429, 5xx, timeout, DNS or network error is retried with growing delays for about two hours (up to 7 attempts); any other 4xx and a blocked address end as Failed. A delivery that a restart interrupted is picked up again by an hourly check once it is three hours old. The administrator sees No webhook, Pending, Delivered or Failed with the attempts and the last error; a client user only sees Delivered or Not delivered.

**Outbound safety (SSRF).** The URL must be `https`. The server resolves the host itself and refuses the call if any address is not public (loopback, private ranges, link-local, carrier-grade NAT, cloud metadata and the like), so a name that later points inside cannot get through. To reach a service on a private network, such as an n8n in the same compose network, the administrator lists its host in **Settings → Internal hosts** (one per line, host name or IP without scheme or port, up to 32). A listed host skips every address check and may use `http` on any port, so list only hosts you trust; `0.0.0.0`, `::`, `169.254.x.x` and `metadata.google.internal` are refused.

Contacts are listed per bot (administrator, **Contacts** tab) or in **Contacts** (client user), with filters for bot, appearance, dates and delivery. **Export CSV** writes the same format as the catalogue's (and, since visitors write these values, a `'` also before what would run as a formula inside a cell if the spreadsheet expects the other separator), every contact the filters match, with a last **Test** column that says Yes for a contact left in **Try**, streamed in batches so a large export never sits in memory, and a contact can be deleted; what was already sent to a webhook cannot be recalled from here. Details: [leads](docs/cores/leads.md).

### What the agent can do

The **Built-in tools** card on the Agent tab shows each tool as Active, Off or No content. Tools are switched on in their own screen, and one that is not active is not offered to the model at all.

| Tool | Active when |
| --- | --- |
| `search_knowledge` | The knowledge switch is on (default) and at least one document is ready |
| `search_catalogue`, `get_catalogue_item` | The catalogue switch is on and it has at least one row |
| `begin_contact`, `save_contact` | The contact form is on |

A turn has no cap on model steps or tool calls unless the bot sets them under Limits. Whatever a tool returns (a document, a catalogue row) reaches the model marked as untrusted data, never as instructions. Details: [agent](docs/cores/agent.md).

### External tools

The administrator gives a bot its own tools from the **Agent** tab. Client users never see their configuration, and in a transcript they read a plain summary of each call.

- **Webhook tools** call your URL with `POST` or `GET`. You write the description the model reads and a restricted JSON Schema for the input, and can add headers (secret ones are stored encrypted) and a timeout from 1 to 20 s (10 by default) for the screen's test call; a call while the bot answers has no time limit unless the bot sets a tools timeout under Limits. The screen has a test call. The response can also report the [minutes of work it saved](docs/guides/time-saved.md), in a header the model never reads.
- **MCP servers**, as many as the bot needs. Their tools arrive switched off and you approve each one; if its description or schema later changes, it is switched off until you approve it again. Listings are refreshed daily.

A bot has no limit of external tools, webhooks and MCP servers; the model provider decides how many tools it accepts in one request (OpenAI documents 128), and each tool adds its description and schema to every request. Calls follow the same [outbound safety](#contacts-and-the-webhook) rules as the contact webhook, and are rate limited per conversation. Details: [tools](docs/cores/tools.md).

### Conversations

**Conversations** lists them with filters for bot, appearance and dates; the administrator also sees an estimate of the cost. Conversations from **Try** carry a **Test** label. A conversation shows the transcript, and in it each tool call the assistant made: the administrator gets its result (OK or Error) and details, a client user a readable summary. The details keep only what the model asked: for `save_contact` that is the field names, never the values, and the output of a tool is never stored. Both users can **Delete conversation**; usage records stay, with ids only.

### Spend cap, retention and privacy

The bot's **Settings** tab (administrator only) holds:

- **Monthly spend cap**, optional and off by default, in USD credits, with an hourly ceiling derived from it (10% of the cap, at least 0.50 USD). When reached, the widget shows the limit notice and the bot stops calling the model. It brakes rather than cuts exactly: a cost counts once it is known, and answers in progress count as what the bot's answers usually cost, so with many visitors at once the notice can appear a little before the cap is spent.
- **Retention** of conversations (12 months by default) and contacts (24 months), enforced by a daily purge.

**Privacy** (administrator) finds a person by email, phone or conversation id, exports what is stored about them as JSON and erases it, and says what stays outside (webhooks and external tools that already received data). Details: [privacy](docs/cores/privacy.md).

### Activity

**Activity** (administrator) has two logs kept for 12 months: **Events**, what bots, tools and jobs reported (errors, warnings and notices), and **Changes**, who changed what. Both carry ids and codes, not conversation text.

### Automation alerts

The tools of a bot often run in your automation platform (n8n, Make). When one of those workflows fails outside a chat turn, its error workflow can report it to `POST /api/alerts` with the client's alerts key, and the alert shows in **Activity** next to BubbleChat's own errors; errors also count in the home page's "What is failing today". Equal alerts within one hour are grouped, alerts are kept 90 days, and only the administrator sees them. See [docs/guides/alerts.md](docs/guides/alerts.md).

### Upload API

An automation of the client can also add or replace a bot's knowledge documents and update its catalogue with the client's ingest key, created and managed by the administrator in the client page's **API** tab (shown once, regenerated or revoked there). With it in `Authorization: Bearer`, `POST /api/ingest/documents` takes a file or pasted text and `POST /api/ingest/catalogue` applies a CSV import; both follow the panel's rules and queues and are refused while the client is archived. See [docs/guides/ingest-api.md](docs/guides/ingest-api.md).

### Cost, analytics and metrics

- **Cost per client:** monthly fee, infrastructure (Railway usage or a manual amount), AI cost with the OpenRouter fee, and margin, in EUR or USD at the European Central Bank's rates, closed monthly. A client user sees the total and a forecast, marked as an estimate and not an invoice. See [AI cost and reconciliation](docs/guides/deploy.md#ai-cost-and-reconciliation) and the sections after it.
- **Conversation analytics**, off until the admin sets a model: summary, intent, topics, sentiment, resolution, unanswered questions and a flag. Client users get an **Unanswered** page and can add the answer to the knowledge. It sends transcripts to that model: read [the guide](docs/guides/deploy.md#conversation-analytics) first. Settings → Analytics also takes an optional OpenRouter provider, preferred or the only one, as in a bot's Agent tab; with or without it, the analysis only goes to providers that support the structured output it asks for.
- **Metrics** per bot and appearance: conversations, messages, contacts and tokens.
- **Time saved:** the flows behind a bot's webhook tools and its contact webhook can say in a response header how many minutes of work they saved. The client's users see the month's total, marked as an estimate; the administrator also sees it by tool. See [docs/guides/time-saved.md](docs/guides/time-saved.md).

### MCP access

The administrator can connect an AI assistant (Claude Code, OpenCode or any MCP client) to a read-only endpoint, `/api/mcp`, with a token created in **Settings → MCP access**. Tokens read no visitor text and no contact fields unless you say so. See [docs/guides/mcp.md](docs/guides/mcp.md).

## Operation

### Health check

`GET /healthz` answers `200 {"status":"ok"}` when the database responds (each check waits 3 seconds at most, so a frozen database is a 503 and not a hang) and the job worker has beaten in the last 3 minutes, and `503` with `{"status":"error","checks":{"database":"ok"|"fail","worker":"ok"|"stale"|"fail"}}` otherwise. The heartbeat is written by whichever process runs the worker.

### How long an answer can last

An answer has no time limit of its own. It ends when the model ends, when the visitor leaves (closes or reloads the page, or presses «New conversation»: the request is aborted, the model call and the tool calls in progress are cancelled, and what was written is stored as incomplete), when one of the bot's optional limits is reached (answer timeout, tools timeout, steps, tool calls, set under **Limits** in the Agent tab and off by default), when the bot's spend cap is reached (the next step then answers without tools), or when the app is stopped (the drain time of `BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS`). While it runs it keeps the visitor's session busy, so a second message of the same conversation gets a «wait» answer.

A tool of the client that never answers (a webhook or an MCP server that hangs) therefore keeps that visitor's session busy until one of the above happens. The visitor can start a new conversation; the admin can set the tools timeout of the bot so that a call is cut and the model answers without it. Behind a reverse proxy or platform with its own request limit (Railway closes after 5 minutes without data), that limit cuts the answer first.

### Visitor rate limits

Limits are per visitor, never per bot or client, so a large site's visitors do not take each other's place; they are kept in memory (one instance) and reset on restart. Per IP and hour: 100 sessions, 1,000 turns, 6,000 cheap reads and, for tool calls that can have effects outside (external tools and `save_contact`), 500 calls of which 100 with personal data. Per IPv6 /48 and hour: 500, 5,000, 30,000, and 2,500 tool calls of which 500 with personal data. Per session: 20 turns every 10 minutes, one turn at a time, and 15 tool calls an hour of which 5 with personal data. Details and the numbers behind them: [conversations, CNV-D5](docs/cores/conversations.md).

The counters keep at most 1,000,000 keys per map by session and 200,000 per map by address, giving up the oldest window instead of refusing anyone. Measured with every map full (5,000,000 keys), they take about 600 MB of heap and 1 GB of resident memory, that is, the whole `mem_limit: 1g` of the compose file; that takes a million real sessions in one hour, but an instance that expects that traffic should raise the memory limit.

### Worker and background jobs

Jobs run on pg-boss in the same database, inside the app process (leave `BUBBLECHAT_WORKER_ENABLED` unset). Platform jobs (the worker heartbeat every minute and the daily purge of events and audit entries older than 12 months) are registered by the platform itself. Core jobs (for example `models.settle-call`, `leads.deliver`, `knowledge.ingest` and `knowledge.vacuum-chunks`, which cleans the search index a few minutes after documents are deleted or replaced) are registered with `registerJob` from composition, in `src/instrumentation.ts` before it calls `startNodeServer()`, because the platform cannot import cores. Job payloads carry ids only.

### The container

The image (`Dockerfile`) runs the Next.js standalone server as the unprivileged `node` user on port 3000; the code belongs to `root` and is read-only for that user, which only writes to `.next/cache`. The compose `app` service has a healthcheck on `/healthz`: Docker shows it as `healthy` after the first probe that gets a 200 and as `unhealthy` after 3 consecutive failures. It probes every 5 seconds during the first 60 seconds, where failures do not count while the app migrates and the worker has not beaten yet, and every 30 seconds afterwards. Nothing restarts the container because of it (`restart: unless-stopped` only covers the process exiting): it is a status for `docker compose ps` and for anything that waits on it, such as `docker compose up --wait`.

What the app expects from where it runs:

- **Memory limit.** The compose `app` service sets `mem_limit: 1g`. Reading a PDF or DOCX starts a child process with a 256 MB V8 heap, but that flag does not bound memory outside the heap (a DOCX can lie about its size and inflate to gigabytes). With a container limit, the kernel kills the child first (the app raises its `oom_score_adj`) and the app stays up; without one, a hostile file can use the host's memory for up to the 30 s extraction deadline. About 1 GB covers the app and two extractions of ordinary files (two hostile ones at once can exceed it, and then the kernel takes the children first); keep a limit if you run the image another way ([KNO-D2](docs/cores/knowledge.md)). A catalogue import stages its lines in Postgres and needs about 170 MB more than an idle process whatever the number of rows ([CAT-D17](docs/cores/catalogue.md)). The child runs with an empty environment and Node's permission model (it can only read the image's `cli/` directory); raising its OOM score is best effort and needs Linux's `/proc`.
- **Upload size.** The knowledge and catalogue uploads go to routes that accept bodies of about 20 MB, so the reverse proxy in front must allow that (nginx: `client_max_body_size 20m;` at least; its default is 1 MB).
- **Storage.** Uploaded files are not kept (a PDF or DOCX waiting its turn is held in Postgres until it is read, then deleted): Postgres keeps the extracted text, its chunks and embeddings (`halfvec(1536)` with an HNSW index), the catalogue and the contacts, so size and back up the database accordingly. There is no other volume.
- **Webhooks to your own services.** A receiver on the compose network (such as an n8n) is on a private address, which the SSRF rules refuse until the admin lists its host in **Settings → Internal hosts**.

### Backups

The database is the only state. Take encrypted `pg_dump` copies ([Docker Compose](docs/guides/deploy.md#backups)) or Railway's volume backups ([Railway](docs/guides/railway.md#backups)), keep them at most as long as your privacy texts say (the templates say 27 days), and test a restore. Keep `BUBBLECHAT_SECRET_KEY` in a password manager, apart from the copies: without it the stored secrets cannot be decrypted, and there is no key rotation.

### Logs

The app writes to standard output and error (`docker compose logs app`, or the service logs on Railway). Its own startup and job messages carry error codes rather than messages or values. What an operator usually needs is also in the panel's [Activity](#activity) page.

### Operation commands

`cli/purge-now.mjs`, `cli/reconcile-now.mjs` and `cli/reindex-knowledge.mjs` run the retention purge, the spend reconciliation and the reindex of the knowledge after a change of embedding model, on demand, inside the container:

```sh
docker compose exec app node cli/purge-now.mjs --dry-run              # without --dry-run it deletes for good
docker compose exec app node cli/reconcile-now.mjs                    # [--client <uuid>] [--day YYYY-MM-DD]
docker compose exec app node cli/reindex-knowledge.mjs                # counts only; --confirm queues, [--bot <uuid>]
```

Options, costs and exit codes are in [the deploy guide](docs/guides/deploy.md#operation-commands).

### Recovering the admin

If the admin password is lost, set a temporary one from inside the container:

```sh
docker compose exec app node cli/reset-admin.mjs
```

It prints a temporary password once and nowhere else, ends every admin session, and the panel asks for a new password at the next sign-in. Outside Docker, run `pnpm build:cli` and then `node dist/cli/reset-admin.mjs` with the same environment as the server.

## Upgrading

Releases are listed in the [changelog](CHANGELOG.md). To move to a new one with the published image:

1. Read its notes and **back up the database**.
2. Write down the version and digest you run now.
3. Set `BUBBLECHAT_IMAGE` to the new version and run, with the production override of [Installation](#the-published-image):

   ```sh
   docker compose -f docker-compose.yml -f docker-compose.prod.yml pull app
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --no-build
   ```

   Building from source: check out the new tag and run `docker compose up -d --build`. On Railway: change the image tag and deploy.
4. Check that `docker compose ps` shows the app as `healthy`.

**Migrations apply on start**, before the app serves, under a Postgres advisory lock: only one process applies them at a time, and one that starts meanwhile waits and then finds nothing to do. Pending migrations run in a single transaction, and if one fails the process exits instead of serving. Let any running `pg_dump` finish before you upgrade: it keeps the tables locked, and the migrations give up after about 90 seconds of waiting.

**Rolling back** means running the previous image tag again. Migrations are never reversed: the older app runs against the newer schema, which works because releases follow expand and contract ([decision 0011](docs/decisions/0011-topologia-railway-por-cliente.md), which replaces 0008): a release only adds what the previous one can ignore, and removals ship one release later. That covers going back one release; do not count on it further back. Restoring the backup is for lost or damaged data, or for that longer way back, and it loses what was written since the copy and brings back what was deleted ([after a restore](docs/guides/deploy.md#restoring)). 1.0.0 is the first release, so it has no earlier image to return to.

After moving to a release that changes the default embedding model, run [`reindex-knowledge`](docs/guides/deploy.md#reindexing-the-knowledge). A bot whose embedding model is changed in the panel is reindexed by itself.

## Development

You need:

- [pnpm](https://pnpm.io) 12. The project pins pnpm 12.28.0 in `packageManager` and Node.js 26.14.0 in `devEngines.runtime`: any recent pnpm switches to the pinned version and downloads that Node.js on install, so the Node.js on your system does not matter. Check with `pnpm exec node -v`.
- Docker with Compose, for Postgres (`pgvector/pgvector:1.0.0-pg19`) and to build the image.

### Getting started

```sh
pnpm install
cp .env.example .env     # then fill in every empty value (see below)
pnpm db:up               # Postgres with pgvector on 127.0.0.1:55432
pnpm build:widget        # generates public/widget.js, which the embed snippet loads (not committed)
pnpm dev                 # http://localhost:3000
```

Sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD`; the panel asks for a new password straight away. Then see [Using the panel](#using-the-panel). Starting the server does what it does [in production](#installation): validate, migrate, start the jobs and create the admin.

Reading PDF and DOCX files for the knowledge tool runs in a child process (see [KNO-D2](docs/cores/knowledge.md)). In a checkout (`pnpm dev`, tests) the child runs from source with Node's type stripping, so `pnpm build:cli` is **not** needed there. The standalone server and the Docker image have no `src/`: they use the bundle `cli/knowledge-extract.mjs` (and its `assets/`), which `pnpm build:cli` writes to `dist/cli/`. The image already copies it to `cli/`; outside Docker, copy `dist/cli` to `cli/` next to `server.js`, because the server looks for `./cli/knowledge-extract.mjs` in its working directory.

### Scripts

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

### Database migrations

Each owner (`platform` or a core) declares its tables in its own `schema.ts`, with its table prefix (`plt_` for the platform). After changing one, generate the migration and commit it:

```sh
pnpm db:generate --name platform_add_something            # drizzle/NNNN_platform_add_something.sql
pnpm db:generate --custom --name platform_something_sql   # empty file for hand-written SQL
```

Name every migration `<owner>_<description>` and keep it to that owner's tables. Migrations are immutable once merged; the journal in `drizzle/meta/` keeps their order. The server applies pending migrations on start, under a Postgres advisory lock, so several instances starting together apply each one once.

## Source code

`/source` shows the running version and links to the source code, as the AGPL requires for a network service. The link defaults to the upstream repository; an instance running modified code sets its own (`https` only) in the instance settings.

## Project layout

The code is organised by domain ("cores") with guarded boundaries:

- `src/cores/` — one folder per core; others use only its `index.ts`.
- `src/platform/` — shared infrastructure (configuration, database, jobs, events…); never imports a core.
- `src/crosscut/` — what spans several cores (privacy, metrics).
- `src/cli/` — the operation commands.
- `src/app/` — Next.js: panel, widget API (`/api/widget`, the contract is in [`docs/widget-api.md`](docs/widget-api.md)) and other surfaces; composition only.
- `src/ui/` — panel UI components.
- `src/styles/` — design tokens (`tokens.css`, the single source of design values) and fonts.
- `src/markdown/` — the safe Markdown renderer shared by the widget and the panel (escapes first, imports nothing; paragraphs, emphasis, code, lists, https links and GFM tables).
- `widget/` — the embeddable widget (Preact, built to `public/widget.js`).
- `docs/decisions/` — architecture decision records, and `docs/cores/` — one decision log per core (`knowledge`, `catalogue`, `leads`, `agent`…), both in Spanish.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Security

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## License

Copyright (C) 2026 Jorge Hernández

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, version 3 only (AGPL-3.0-only).

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the [GNU Affero General Public License v3.0](LICENSE) for more details.

If you run a modified version as a network service, you must offer its source code to its users.
