# Deploying with Docker Compose

This guide covers running BubbleChat on one machine with Docker Compose, behind a TLS reverse proxy, and the routine operations: backups, upgrades, rollbacks. For Railway, see [railway.md](railway.md). The variable reference lives in the [README](../../README.md#configuration); this guide says how to fill each one in for a real deployment.

## What you need

- A Linux host with Docker and Compose 2.24 or newer (the override file below uses `!reset`).
- A domain name pointing at the host, and a reverse proxy that terminates TLS (nginx, Caddy or Traefik).
- An OpenRouter key if you want the chat to answer (`OPENROUTER_API_KEY` is optional at start).
- A password manager. You will keep two things in it that must never live only on the server: `BUBBLECHAT_SECRET_KEY` and the Postgres passwords.

## The image

Release tags (`v*`) publish an image to GitHub Container Registry:

```text
ghcr.io/<owner>/bubblechat:<version>      # package.json version, without the "v": tag v0.3.0 is :0.3.0
ghcr.io/<owner>/bubblechat:sha-<7 chars>  # the same build, by commit
```

There is no `latest` tag, on purpose: always name a version. Each image carries a provenance attestation. `/source` in the panel shows the same version as the tag. GHCR creates the package private on its first publish; if you publish your own build and want others to pull it without credentials, make it public under GitHub → Packages → bubblechat → Package settings → Change visibility. Otherwise `docker login ghcr.io` with a token that has `read:packages` first.

The Postgres image is pinned by digest, the same value in `docker-compose.yml` and in CI:

```text
pgvector/pgvector:1.0.0-pg19@sha256:982950097fbc56a7e66f3e2a064d767c7421bd58cf879d9ea1e4be403e2bb837
```

The digest is the multi-arch index, so it works on amd64 and arm64.

### Using the published image instead of building

`docker-compose.yml` builds the app from the checkout (`build: .`). To run the published image, leave that file untouched and add an override that drops the build. Create `docker-compose.prod.yml` next to it:

```yaml
services:
  app:
    image: ${BUBBLECHAT_IMAGE:?set BUBBLECHAT_IMAGE to ghcr.io/<owner>/bubblechat:<version>}
    build: !reset null
```

Then pass both files on every command, with the version in the environment (or in `.env`):

```sh
export BUBBLECHAT_IMAGE=ghcr.io/<owner>/bubblechat:0.3.0
docker compose -f docker-compose.yml -f docker-compose.prod.yml pull app
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --no-build
```

To avoid typing the files each time, put `COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml` in `.env`. The commands in the rest of this guide are written as plain `docker compose ...` and assume you did.

## Configuration

```sh
cp .env.example .env
chmod 600 .env
```

The server validates this file at start and exits listing the invalid variable names (never their values) if anything is wrong. Generate the secrets on the host:

| Variable | Required | How to fill it |
| --- | --- | --- |
| `BUBBLECHAT_PUBLIC_URL` | yes | The real public origin, scheme, host and port included: `https://chat.example.com`. See the warning below. |
| `BETTER_AUTH_URL` | yes | Exactly the same origin as `BUBBLECHAT_PUBLIC_URL`; start refuses a different one. |
| `BUBBLECHAT_SECRET_KEY` | yes | `openssl rand -base64 32`. It encrypts secrets stored in the database. Keep it as described under [backups](#backups). |
| `BETTER_AUTH_SECRET` | yes | `openssl rand -base64 32` (at least 32 characters). Changing it signs everyone out. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | yes | The single admin, created on the first start only; the password is 12 to 128 characters and the panel asks for a new one at the first sign-in. After that these two variables do nothing. |
| `POSTGRES_PASSWORD` | recommended | Password of the `bubblechat` role the app connects as. `openssl rand -hex 32`: URL-safe characters only, because it becomes part of `DATABASE_URL`. The default `bubblechat` is for local development. |
| `POSTGRES_SUPERUSER_PASSWORD` | recommended | Password of the `postgres` superuser. `openssl rand -hex 32`. The app never uses it; it initialises the volume and you use it for backups. |
| `DATABASE_URL` | yes | Compose overrides it for the app container (`postgres://bubblechat:${POSTGRES_PASSWORD}@db:5432/bubblechat`), so the value in `.env` only matters outside compose. |
| `OPENROUTER_API_KEY` | no | One OpenRouter key for the instance. |
| `OPENROUTER_BASE_URL` | no | Another OpenRouter-compatible endpoint: `https`, no credentials, query or fragment. |
| `BUBBLECHAT_TRUSTED_PROXIES`, `BUBBLECHAT_CLIENT_IP_HEADER` | see below | How the app learns each visitor's IP behind your proxy. |
| `BUBBLECHAT_WORKER_ENABLED` | no | Leave unset. `false` makes this process only queue jobs, and a separate worker process must then run them and keep `/healthz` green. |
| `APP_PORT`, `POSTGRES_PORT` | no | Host ports, published on `127.0.0.1` only (defaults 3000 and 55432). |

Do not set `PORT` or `HOSTNAME`: the image already sets `PORT=3000` and `HOSTNAME=0.0.0.0`.

> **`BUBBLECHAT_PUBLIC_URL` must equal the origin people really use.** Panel uploads (knowledge documents, the catalogue CSV, images) are checked against it through the `Origin` header; with a different scheme, host or port every upload is refused with 403, and redirects (the sign-in redirect included) go to the wrong host. Outside `localhost`, `127.0.0.1` and `[::1]` it must be `https`.

After the first `docker compose up -d`, the app migrates the database, starts the job queue and creates the admin. If any of those fails it exits instead of serving, so `docker compose logs app` is the first place to look.

## Behind a TLS reverse proxy

Compose publishes the app on `127.0.0.1:3000` only, so nothing reaches it except a proxy on the same host. Point the proxy there and give it the three jobs below.

### 1. Forward the visitor's IP, and tell the app how to read it

The sign-in limit (10 attempts per address every 5 minutes) and the widget's limits need the real visitor address. There are two ways to give it to the app; pick the one that matches your proxy, never both.

**The proxy appends to `X-Forwarded-For`** (nginx with `$proxy_add_x_forwarded_for`, Traefik, Caddy). Set `BUBBLECHAT_TRUSTED_PROXIES` to the addresses the proxy connects from, as IPs or CIDR ranges separated by commas. A proxy on the Docker host reaches the container from the compose network's gateway, so `172.16.0.0/12` (Docker's default bridge ranges) works; narrow it if you can. The app reads the chain from the right, skips trusted proxies and takes the first address that is not one. It never trusts the leftmost entry, which the client writes.

**The proxy sets its own header** (`CF-Connecting-IP` from Cloudflare, `X-Real-IP`). Set `BUBBLECHAT_CLIENT_IP_HEADER` to that header name. Only do it when the proxy overwrites any value the client sent and the app cannot be reached except through the proxy. If a client can send that header itself, it can pick its own address and the limits stop meaning anything.

**No proxy, or neither variable set.** The image starts the server with a preload (`cli/client-ip-preload.mjs`) that rewrites `X-Forwarded-For` from the TCP connection, which a client cannot forge. Behind a proxy that means every visitor shares the proxy's address.

What goes wrong, from the code:

- With `BUBBLECHAT_CLIENT_IP_HEADER` set and the header missing or not an IP address, every `/api/widget` request fails with a 500 (the app logs `widget.client_ip_missing`, at most once a minute) instead of sharing a limit. Sign-in requests with no usable address share one counter.
- With a header that clients can forge, each request can claim a new address, so the sign-in and widget limits can be bypassed: password guessing and free use of your model quota.
- With neither variable behind a proxy, ten failed sign-ins from anyone lock every admin out for five minutes, and the widget limits are shared by all visitors.
- Starting the standalone server in production without the preload and without `BUBBLECHAT_CLIENT_IP_HEADER` fails at start. The image always loads the preload.

Test it once after setting it up: send 11 wrong passwords to `POST /api/auth/sign-in/email` from your own machine; the 11th must answer 429. Then repeat with a forged header (`-H 'X-Forwarded-For: 203.0.113.9'`, or the header you configured, a different value each time): if it never answers 429, the header is spoofable and you must fix the proxy. The counter lives in the database for 5 minutes, so wait before you run the second pass from the same address.

### 2. Do not buffer the widget's answer

`POST /api/widget/turn` streams the model's answer as it is written. Its content type is `text/plain; charset=utf-8` (plain text chunks, not `text/event-stream`) and it already sends `Cache-Control: no-store, no-transform` and `X-Accel-Buffering: no`. nginx honours that header by itself; the explicit directives below also cover proxies that ignore it. Do not enable response compression or caching for `/api/widget`, since a proxy that waits to compress `text/plain` delays the first words.

```nginx
server {
    listen 443 ssl;
    server_name chat.example.com;
    # ssl_certificate ... (certbot or your own)

    client_max_body_size 25m;   # knowledge documents and catalogue CSVs go up to 20 MB

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

    location /api/widget/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_buffering off;
        gzip off;
        proxy_read_timeout 120s;
    }
}
```

With this `X-Forwarded-For` setup, set `BUBBLECHAT_TRUSTED_PROXIES=172.16.0.0/12`. Caddy and Traefik stream without extra settings. Check it end to end once: open the widget and watch that the answer appears word by word, not all at once. nginx refuses bodies over 1 MB by default, so without `client_max_body_size` the panel's document and CSV uploads (20 MB at most in the app) fail at the proxy.

### 3. HSTS

When `BUBBLECHAT_PUBLIC_URL` is `https`, the app itself sends `Strict-Transport-Security: max-age=31536000` (one year, no `preload`) on panel pages. API routes, static assets and `/healthz` do not get it from the app. If you want it on every response, add it in the proxy (nginx: `add_header Strict-Transport-Security "max-age=31536000" always;`). Session cookies use the `__Secure-` form over https, and theme cookies are marked `Secure` too when the public URL is https.

## Backups

The database is the only state: panel users, bots, conversations, leads, knowledge, catalogue, images and the encrypted secrets. A logical dump with `pg_dump` is portable across hosts and Postgres patch versions.

```sh
docker compose exec -T db pg_dump -U postgres -Fc bubblechat > bubblechat-$(date +%F).dump
```

`-Fc` is the custom format that `pg_restore` reads. The superuser connects over the container's local socket, so no password is needed. Run it from cron, copy the file off the host, and keep several generations. A dump taken from a running server is consistent.

**Keep `BUBBLECHAT_SECRET_KEY` in a password manager, apart from the dumps.** The secret headers of a bot's lead webhook are stored encrypted with it, and so is anything else the app encrypts later. A restored backup without the same key cannot decrypt them (the webhook's test send then fails with `secret_unreadable`), and there is no key rotation in v1. A backup that sits next to the key it needs protects nothing if the disk is stolen, and a backup without the key is incomplete. The same goes for `BETTER_AUTH_SECRET`, though losing it only signs people out.

### Restoring

Restore into a fresh volume so the init script creates the role, the database and the extensions first:

```sh
docker compose down
docker volume rm bubblechat_db-data      # destroys the current database: only if you mean to
docker compose up -d db                  # the init script runs on the empty volume
docker compose exec -T db pg_restore -U postgres -d bubblechat --exit-on-error < bubblechat-2026-12-09.dump
docker compose up -d
```

The volume name is `<project>_db-data`; the compose project is `bubblechat`, but check with `docker volume ls`. The dump restores table ownership to the `bubblechat` role, which the init script creates with the password from your `.env`, so use the same `POSTGRES_PASSWORD`. Start the app only after the restore, with the same `BUBBLECHAT_SECRET_KEY` it had.

**Test the restore before you need it**, on a machine or project name that is not production (`docker compose -p bubblechat-restore ...`, with other ports in `.env`). Then prove the secrets survive: in the panel, open the contact form page of a bot whose webhook has a secret header and use its test send; if the destination receives the sample lead with that header, the key and the data match. Do this once at set-up and after any change in how you take backups.

**Data you removed after the backup date comes back.** A restore returns the database to the dump's moment: conversations or leads purged since, and any person you erased on request after that date, reappear. Before reopening the instance to users, follow the procedure in [../legal/README.md](../legal/README.md) for repeating erasures, and let the scheduled purges run again. In this version the only purge job is the daily one for events and audit entries older than 12 months (03:17); the retention purge of conversations and leads and the erasure of a person are still to come, and the procedure covers them once they exist. Keep a record of every erasure with its date so you can repeat it after a restore.

## Upgrading

1. Read the release notes for the version you move to, and take a backup (above).
2. Change the version in `BUBBLECHAT_IMAGE` (or the tag you built), then:

   ```sh
   docker compose pull app
   docker compose up -d --no-build
   docker compose ps       # app: healthy
   ```

3. The new container applies pending migrations before it serves, under a Postgres advisory lock, so even two instances starting together apply each one once. `/healthz` answers 503 until the migrations are done and the worker has beaten once; the container healthcheck allows 60 seconds before failures count. A migration that fails makes the process exit, so `docker compose logs app` tells you why.

Always name a version. Do not use `latest`: none is published.

## Rolling back

Set the previous version in `BUBBLECHAT_IMAGE` and run the same `pull` and `up -d --no-build`. Schema changes follow expand and contract: a release only adds what the previous one can ignore, and removals ship a release later, so the previous version starts against the newer schema. You do not restore the database for a normal rollback. A restore is for data loss, not for returning to an older version.

## Health and monitoring

`GET /healthz` answers `200` when the database responds and the worker has beaten in the last 3 minutes, and `503` otherwise. Nothing restarts the container because of it. Point an external probe (UptimeRobot or similar) at `https://chat.example.com/healthz` and send the alert to an address you read.

## Recovering the admin

```sh
docker compose exec app node cli/reset-admin.mjs
```

It prints a temporary password once, ends every admin session and asks for a new password at the next sign-in.
