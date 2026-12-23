# Deploying with Docker Compose

This guide covers running BubbleChat on one machine with Docker Compose, behind a TLS reverse proxy, and the routine operations: backups, upgrades, rollbacks. For Railway, see [railway.md](railway.md). The variable reference lives in the [README](../../README.md#configuration); this guide says how to fill each one in for a real deployment.

## What you need

- A Linux host on **amd64** with Docker and a recent Docker Compose v2 (the override file below uses `!reset`; Docker's documentation does not state the minimum version, and this guide was tested with Compose 5.8, so check the result with `docker compose config`). The published app image is linux/amd64 only: on an arm64 host build from source instead (see [below](#using-the-published-image-instead-of-building)).
- A domain name pointing at the host, and a reverse proxy that terminates TLS (nginx, Caddy or Traefik).
- An OpenRouter key if you want the chat to answer (`OPENROUTER_API_KEY` is optional at start).
- A password manager. You will keep two things in it that must never live only on the server: `BUBBLECHAT_SECRET_KEY` and the Postgres passwords.

## The image

Release tags (`v*`) publish an image to GitHub Container Registry:

```text
ghcr.io/<owner>/bubblechat:<version>      # package.json version, without the "v": tag v1.0.0 is :1.0.0
ghcr.io/<owner>/bubblechat:sha-<7 chars>  # the same build, by commit
```

There is no `latest` tag, on purpose: always name a version, normally the latest of the [releases](https://github.com/jorgehn98/bubblechat/releases). The release workflow publishes only when CI passed for the commit and refuses to overwrite a version tag that already exists. `/source` in the panel shows the same version as the tag.

Provenance: every image carries BuildKit provenance, which is **unsigned** (it describes how the image was built). Once the repository is public, releases also get a signed GitHub build attestation, which you can check before running an image:

```sh
gh attestation verify "oci://ghcr.io/<owner>/bubblechat:<version>" --owner "<owner>"
```

**1.0.3 has no signed attestation.** Its release built and published the image, and then the attestation step failed with a transient error from Sigstore (a 500). It cannot be added afterwards: an attestation made by a later workflow run would state that run as the one that built the image, which is not true, so `gh attestation verify` fails for 1.0.3 and that is expected. Its BuildKit provenance is there as for any version; check it by digest, or run 1.0.4 or later. Since 1.0.4 the workflow tries the attestation a second time, a minute after a failed first attempt and in the same run; if both fail, the release fails and the fix is the next patch version.

A registry tag is technically mutable even though the workflow never overwrites one, so pin the app by **digest** and keep the digest of the version you leave. The release's job summary prints the digest of each image; you can also read it with:

```sh
docker buildx imagetools inspect "ghcr.io/<owner>/bubblechat:<version>"     # the "Digest:" line
```

and then write the reference as `ghcr.io/<owner>/bubblechat:<version>@sha256:<digest>` (the tag stays readable; the digest is what Docker pulls). Record each digest you deploy: it is what you set again to roll back.

GHCR creates the package private on its first publish. If you publish your own build and want others to pull it without credentials, make it public under GitHub → Packages → bubblechat → Package settings → Change visibility. Otherwise `docker login ghcr.io` with a token that has only `read:packages`, created for this host and stored in your password manager; it is not needed once the package is public.

The Postgres image is pinned by digest, the same value in `docker-compose.yml` and in CI:

```text
pgvector/pgvector:1.0.0-pg19@sha256:982950097fbc56a7e66f3e2a064d767c7421bd58cf879d9ea1e4be403e2bb837
```

The Postgres digest is a multi-arch index, so that image runs on amd64 and arm64. The **app image is linux/amd64 only**.

### Using the published image instead of building

`docker-compose.yml` builds the app from the checkout (`build: .`). To run the published image, leave that file untouched and add an override that drops the build and stops publishing Postgres. Create `docker-compose.prod.yml` next to it:

```yaml
services:
  app:
    image: ${BUBBLECHAT_IMAGE:?set BUBBLECHAT_IMAGE to ghcr.io/<owner>/bubblechat:<version>}
    build: !reset null
    environment:
      # Compose stops if a password is missing, but accepts the development defaults of .env.example: replace both.
      DATABASE_URL: postgres://bubblechat:${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD}@db:5432/bubblechat
  db:
    environment:
      POSTGRES_PASSWORD: ${POSTGRES_SUPERUSER_PASSWORD:?set POSTGRES_SUPERUSER_PASSWORD}
      BUBBLECHAT_DB_PASSWORD: ${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD}
    # Not even on loopback: the app reaches Postgres as db:5432 over the compose network.
    ports: !reset []
```

The base file publishes Postgres on `127.0.0.1:55432` for local development and the integration tests, which need that port; a production host does not, and the app does not use it. On an arm64 host, remove the two `app` lines from the override (keep the `db` part), check out the release tag and run `docker compose up -d --build`, which builds the image from the checkout.

Fill in `.env` first, with your own two Postgres passwords ([Configuration](#configuration)). Then pass both files on every command, with the version in the environment (or in `.env`):

```sh
export BUBBLECHAT_IMAGE="ghcr.io/<owner>/bubblechat:<version>@sha256:<digest>"
docker compose -f docker-compose.yml -f docker-compose.prod.yml pull app
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --no-build
```

To avoid typing the files each time, put `COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml` in `.env`. The commands in the rest of this guide are written as plain `docker compose ...` and assume you did.

## Configuration

```sh
cp .env.example .env
chmod 600 .env
```

**Replace `POSTGRES_PASSWORD` and `POSTGRES_SUPERUSER_PASSWORD` before the first start.** Unlike the other secrets, they are not empty in the copied file: they hold the public development defaults (`bubblechat` and `postgres`), and nothing stops you from starting with them, not even the production override, which only refuses a missing or empty value.

The server validates this file at start and exits listing the invalid variable names (never their values) if anything is wrong. Generate the secrets on the host:

| Variable | Required | How to fill it |
| --- | --- | --- |
| `BUBBLECHAT_PUBLIC_URL` | yes | The real public origin, scheme, host and port included: `https://chat.example.com`. See the warning below. |
| `BETTER_AUTH_URL` | yes | Exactly the same origin as `BUBBLECHAT_PUBLIC_URL`; start refuses a different one. |
| `BUBBLECHAT_SECRET_KEY` | yes | `openssl rand -base64 32`. It encrypts secrets stored in the database. Keep it as described under [backups](#backups). |
| `BETTER_AUTH_SECRET` | yes | `openssl rand -base64 32` (at least 32 characters). Changing it signs everyone out. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | yes, at every start | The single admin, created on the first start only; the password is 12 to 128 characters, letters and digits only (`openssl rand -hex 16`), because `$`, `#` and quotes have a special meaning in `.env` and can change it without notice, and the panel asks for a new one at the first sign-in. The server validates both variables on every start, so they cannot be removed. Once the admin exists they are not used for anything: a changed email or password has no effect (recovery is [`reset-admin`](#recovering-the-admin)). After the first sign-in you can replace `ADMIN_PASSWORD` with any other random string of 12 or more characters so the original does not stay in `.env`. If the database is ever empty again, the app creates the admin anew from these values. |
| `POSTGRES_PASSWORD` | yes, for any deployment reachable by others | Password of the `bubblechat` role the app connects as. `openssl rand -hex 32`: URL-safe characters only, because it becomes part of `DATABASE_URL`. `.env.example` sets the development default `bubblechat`: replace it before the first `up`. If the variable is missing or empty, the base file falls back to that default and the production override above refuses to start. |
| `POSTGRES_SUPERUSER_PASSWORD` | yes, for any deployment reachable by others | Password of the `postgres` superuser. `openssl rand -hex 32`. The app never uses it; it initialises the volume and you use it for backups. `.env.example` sets the development default `postgres`: replace it before the first `up`. If it is missing or empty, the same applies as for `POSTGRES_PASSWORD`. |
| `DATABASE_URL` | yes | Compose overrides it for the app container (`postgres://bubblechat:${POSTGRES_PASSWORD}@db:5432/bubblechat`), so the value in `.env` only matters outside compose. |
| `DATABASE_POOL_MAX` | no | Connections of the app's own Postgres pool: `10` by default, from `1` to `200`. Raise it if a busy site shows requests waiting for the database. Keep the total under the `max_connections` of your Postgres (`100` by default): the app uses this many, **plus about 10 for the job queue** (pg-boss opens its own pool), and so does each extra worker process if you run one (`BUBBLECHAT_WORKER_ENABLED=false` on the web process and a separate worker). Postgres's own `max_connections` and, in a managed Postgres, its plan are what to raise first. |
| `OPENROUTER_API_KEY` | no | One OpenRouter key for the instance. |
| `OPENROUTER_MANAGEMENT_KEY` | no | An OpenRouter management key. With it, the app creates a workspace and an API key for each new client and reads that key's daily cost from OpenRouter; without it, clients use the instance key unless you paste a key for each one. See [AI cost and reconciliation](#ai-cost-and-reconciliation). |
| `OPENROUTER_WORKSPACE_ID` | no | One OpenRouter workspace for every client's key, instead of one workspace per client. See [AI cost and reconciliation](#ai-cost-and-reconciliation). |
| `OPENROUTER_BASE_URL` | no | Another OpenRouter-compatible endpoint: `https`, no credentials, query or fragment. |
| `ECB_API_URL` | no | Another source of the ECB's daily USD/EUR reference rates, with the same rules. Default: the ECB's data API. |
| `RAILWAY_API_URL` | no | Another Railway GraphQL endpoint, for a test server: `https`, no credentials, query or fragment. Leave it unset to use Railway's public API. |
| `BUBBLECHAT_TRUSTED_PROXIES`, `BUBBLECHAT_CLIENT_IP_HEADER` | see below | How the app learns each visitor's IP behind your proxy. |
| `BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS` | no | Seconds a stop waits for the answers in progress before cutting them (default `120`, `0` to 3600). The orchestrator's grace period must be this plus 30 s: [upgrading](#upgrading). |
| `BUBBLECHAT_WORKER_ENABLED` | no | Leave unset. `false` makes this process only queue jobs, and a separate worker process must then run them and keep `/healthz` green. |
| `APP_PORT`, `POSTGRES_PORT` | no | Host ports, published on `127.0.0.1` only (defaults 3000 and 55432). The production override above stops publishing the Postgres one. |

Do not set `PORT` or `HOSTNAME`: the image already sets `PORT=3000` and `HOSTNAME=0.0.0.0`.

**The two Postgres passwords only take effect on an empty volume.** The init script runs once, when the volume is created; changing `POSTGRES_PASSWORD` or `POSTGRES_SUPERUSER_PASSWORD` in `.env` afterwards does not change the password stored in the database, and the app then fails to connect. To change one later, set it in the database with `psql`, which prompts for it, sends it hashed and keeps it out of the server logs, and then put the same value in `.env`:

```sh
docker compose exec db psql -U postgres -d postgres
\set HISTFILE /dev/null
\password bubblechat
\q
# now set POSTGRES_PASSWORD in .env to the same value, then recreate the containers:
docker compose up -d
```

Use `\password postgres` for the superuser (then update `POSTGRES_SUPERUSER_PASSWORD` too). Recreating the database container is harmless: it only reads these variables on an empty volume. The `bubblechat` password must stay URL-safe (`openssl rand -hex 32`).

> **`BUBBLECHAT_PUBLIC_URL` must equal the origin people really use.** Panel uploads (knowledge documents, the catalogue CSV, images) are checked against it through the `Origin` header; with a different scheme, host or port every upload is refused with 403 (a knowledge document or a catalogue CSV shows a page saying that the public URL must match the address in the browser), and redirects (the sign-in redirect included) go to the wrong host. Outside `localhost`, `127.0.0.1` and `[::1]` it must be `https`.

After the first `docker compose up -d`, the app migrates the database, starts the job queue and creates the admin. If any of those fails it exits instead of serving, so `docker compose logs app` is the first place to look.

## Behind a TLS reverse proxy

Compose publishes the app on `127.0.0.1:3000` only, so nothing reaches it except a proxy on the same host. Point the proxy there and give it the three jobs below.

### 1. Forward the visitor's IP, and tell the app how to read it

The sign-in limit (10 attempts per address every 5 minutes) and the widget's limits need the real visitor address. There are two ways to give it to the app; pick the one that matches your proxy, never both.

**The proxy appends to `X-Forwarded-For`** (nginx with `$proxy_add_x_forwarded_for`, Traefik, Caddy). Set `BUBBLECHAT_TRUSTED_PROXIES` to the addresses the proxy connects from, as IPs or CIDR ranges separated by commas. A proxy on the Docker host reaches the container from the compose network's gateway, so `172.16.0.0/12` (Docker's default bridge ranges) is the simple default. To narrow it to your network, read the subnet with `docker network inspect bubblechat_default --format '{{ range .IPAM.Config }}{{ .Subnet }}{{ end }}'` (the network is named `<project>_default`) and list that subnet instead. Compose recreates the network after `docker compose down`, and its subnet can then change, so re-check it (or keep the wider range) if you take the stack down. The app reads the chain from the right, skips trusted proxies and takes the first address that is not one. It never trusts the leftmost entry, which the client writes.

**The proxy sets its own header** (`CF-Connecting-IP` from Cloudflare, `X-Real-IP`). Set `BUBBLECHAT_CLIENT_IP_HEADER` to that header name. Only do it when the proxy overwrites any value the client sent and the app cannot be reached except through the proxy. If a client can send that header itself, it can pick its own address and the limits stop meaning anything.

> **Cloudflare.** `CF-Connecting-IP` is only safe if your origin accepts connections **only from Cloudflare's address ranges** ([cloudflare.com/ips](https://www.cloudflare.com/ips/)). If anyone can reach the origin directly, they can send that header with any value. Enforce it in the host firewall, or in nginx: with the `real_ip` module, `set_real_ip_from <each Cloudflare range>; real_ip_header CF-Connecting-IP;` makes nginx trust the header only from those peers, and `proxy_set_header X-Real-IP $remote_addr;` then overwrites whatever the client sent, so the app can use `BUBBLECHAT_CLIENT_IP_HEADER=x-real-ip`. Run the forged-header test below to confirm.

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
    listen 80;
    server_name chat.example.com;
    return 301 https://$host$request_uri;
}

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
        proxy_read_timeout 600s;   # a large catalogue import answers only when it ends
    }

    location /api/widget/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_buffering off;
        gzip off;
        proxy_read_timeout 3600s;  # a model that reasons or a slow tool can be silent for minutes
    }
}
```

With this `X-Forwarded-For` setup, set `BUBBLECHAT_TRUSTED_PROXIES=172.16.0.0/12`. Caddy and Traefik stream without extra settings. `proxy_read_timeout` is the longest nginx waits without receiving data (60 seconds by default), so it bounds how long an answer can stay silent and how long an import can take; any other proxy or CDN in front applies its own limit too. Check it end to end once: open the widget and watch that the answer appears word by word, not all at once. nginx refuses bodies over 1 MB by default, so without `client_max_body_size` the panel's document and CSV uploads (20 MB at most in the app) fail at the proxy.

The admin's [MCP endpoint](mcp.md) (`/api/mcp`) refuses a `Host` that is not the one of `BUBBLECHAT_PUBLIC_URL`, so the proxy must forward the public host name, as the `proxy_set_header Host $host;` above does.

### 3. HSTS

When `BUBBLECHAT_PUBLIC_URL` is `https`, the app itself sends `Strict-Transport-Security: max-age=31536000` (one year, no `preload`) on panel pages. API routes, static assets and `/healthz` do not get it from the app. If you want it on every response, add it in the proxy (nginx: `add_header Strict-Transport-Security "max-age=31536000" always;`). Session cookies use the `__Secure-` form over https, and theme cookies are marked `Secure` too when the public URL is https.

## Backups

The database is the only state: panel users, bots, conversations, leads, knowledge, catalogue, images and the encrypted secrets. A logical dump with `pg_dump` is portable across hosts and Postgres patch versions. It holds personal data and the encrypted secrets, so it is written readable only by you and encrypted before it leaves the host. This example encrypts to a GPG public key (the private key stays off this machine, in your password manager); `age` works the same way, with its own recipient option:

```sh
install -d -m 700 /var/backups/bubblechat
#!/usr/bin/env bash
# Without pipefail a failed pg_dump still leaves an "encrypted" empty file and exit code 0,
# and the rotation below would then delete the last good copies.
set -euo pipefail
umask 077
out=/var/backups/bubblechat/bubblechat-$(date +%F).dump.gpg
docker compose exec -T db pg_dump -U postgres -Fc bubblechat |
  gpg --batch --yes --trust-model always --encrypt --recipient backups@example.com -o "$out.tmp"
mv "$out.tmp" "$out"
```

`-Fc` is the custom format that `pg_restore` reads. The superuser connects over the container's local socket, so no password is needed. A dump taken from a running server is consistent. The plain dump never touches the disk because it goes straight into `gpg`. Save it as a script, run it with `bash` from the compose directory (for example from cron), copy the encrypted file off the host if you want an off-site copy, and **rotate every copy within 27 days**: the privacy texts in [`docs/legal`](../legal/procedimiento-derechos-y-brechas.md#después-de-restaurar-una-copia) tell clients that deleted data can stay in backups up to 27 days, and a dump you keep longer breaks that promise. Rotate at the end of the same script, so the old copies go only after a new dump has been written:

```sh
find /var/backups/bubblechat -name 'bubblechat-*.dump.gpg' -mtime +24 -delete
```

(`-mtime +24` removes files at least 25 days old, so with one run a day none reaches 27 days. If the script fails or does not run for some days, nothing is rotated either: delete by hand the dumps that reach the limit.) Do the same on every other place the dumps are copied to. If you decide to keep dumps longer, change the retention wording in the legal templates to match before you do.

**Keep `BUBBLECHAT_SECRET_KEY` in a password manager, apart from the dumps.** The secret headers of a bot's lead webhook are stored encrypted with it, and so is anything else the app encrypts later. A restored backup without the same key cannot decrypt them (the webhook's test send then fails with `secret_unreadable`), and there is no key rotation in v1. A backup that sits next to the key it needs protects nothing if the disk is stolen, and a backup without the key is incomplete. The same goes for `BETTER_AUTH_SECRET`, though losing it only signs people out. Keep the GPG private key apart from both.

### Restoring

Restore into a fresh volume so the init script creates the role, the database and the extensions first. `--wait` matters: during initialisation Postgres runs a temporary server that accepts connections before the role and database exist, and `--wait` returns only when the real server is healthy.

```sh
docker compose down
docker volume rm bubblechat_db-data      # destroys the current database: only if you mean to
docker compose up -d --wait db           # the init script runs on the empty volume
gpg --decrypt bubblechat-2026-12-09.dump.gpg |
  docker compose exec -T db pg_restore -U postgres -d bubblechat --exit-on-error
docker compose up -d
```

(For an unencrypted dump, use `< bubblechat-2026-12-09.dump` instead of the `gpg` pipe.) No `--clean` is needed: the init script already created the extensions and an empty `bubblechat` database, and `pg_restore` skips the extensions it finds, so a clean run finishes with exit code 0 and `--exit-on-error` stops at anything unexpected.

The volume name is `<project>_db-data`; the compose project is `bubblechat`, but check with `docker volume ls`. The dump restores table ownership to the `bubblechat` role, which the init script creates with the password from your `.env`. `pg_dump` does not carry roles or their passwords: the role gets the `POSTGRES_PASSWORD` that your `.env` has when the init script runs, and the restored database works with it. Start the app only after the restore, with the same `BUBBLECHAT_SECRET_KEY` it had.

**Contacts that were pending in the dump are sent again.** The restored instance starts with its worker on, so a contact that was waiting for delivery when the dump was taken goes to its webhook even if it was delivered afterwards. It carries the same `Idempotency-Key`, so a destination that checks that header can discard the repeat; warn the owners of those that do not.

**Test the restore before you need it**, in a copy that cannot act as production. Use another directory, on this host or another one, with a checkout of the same version (and your `docker-compose.prod.yml`, if you use it) and a copy of the production `.env`. The app reads the `.env` of its own directory, so change these values there **before the copy's first start**, and keep the rest, `BUBBLECHAT_SECRET_KEY` above all:

```sh
APP_PORT=3001                                  # production already uses 3000 on the same host
POSTGRES_PORT=55433                            # only matters if the copy publishes Postgres
BUBBLECHAT_PUBLIC_URL=http://localhost:3001    # with production's URL, the copy sends you to production to sign in
BETTER_AUTH_URL=http://localhost:3001
BUBBLECHAT_WORKER_ENABLED=false                # or the copy would deliver the contacts that were pending in the dump
OPENROUTER_API_KEY=
OPENROUTER_MANAGEMENT_KEY=
```

Then restore into it, with the project name on every command so that none touches production:

```sh
docker compose -p bubblechat-restore up -d --wait db
gpg --decrypt bubblechat-2026-12-09.dump.gpg |
  docker compose -p bubblechat-restore exec -T db pg_restore -U postgres -d bubblechat --exit-on-error
docker compose -p bubblechat-restore up -d
```

With the worker off, `/healthz` answers 503 (200 at first if the dump is less than 3 minutes old, until the restored heartbeat expires) and Docker ends up showing the app as `unhealthy`: that is expected here, so do not start the app with `--wait`. Open `http://localhost:3001` (from your own machine, through `ssh -L 3001:127.0.0.1:3001 <host>`), sign in with your panel user and check that the address bar still says `localhost:3001`. Then prove the secrets survive: in the panel, open the contact form page of a bot whose webhook has a secret header and use its test send, which works without the worker; if the destination receives the sample lead with that header, the key and the data match. Do this once at set-up and after any change in how you take backups. The test copy holds real personal data: destroy it (`docker compose -p bubblechat-restore down -v`) as soon as the test is done, and in any case within 27 days.

**Data you removed after the backup date comes back.** A restore returns the database to the dump's moment: conversations or leads purged since, and any person you erased on request after that date, reappear. Before reopening the instance to users, follow the section "Después de restaurar una copia" of the [rights and breaches procedure](../legal/procedimiento-derechos-y-brechas.md#después-de-restaurar-una-copia) (in Spanish): run the purge again, repeat the erasures made after the backup date, and tell the client. Two daily jobs purge on their own: conversations and leads past each bot's retention period at 03:15 UTC, and events and audit entries older than 12 months at 03:17 UTC. A person is erased from the panel's Privacy page (`/privacy`, admin only).

## Upgrading

1. Read the release notes for the version you move to, and take a backup (above). Wait for every `pg_dump` to finish, scheduled ones included, before the next step: a dump keeps every table locked against schema changes while it runs, and the migrations would wait for it.
2. Note the digest you are running now (you need it to roll back), then change the version and digest in `BUBBLECHAT_IMAGE` (or check out the new tag if you build from source), then:

   ```sh
   docker compose pull app
   docker compose up -d --no-build
   docker compose ps       # app: healthy
   ```

3. The new container applies pending migrations before it serves, under a Postgres advisory lock, so even two instances starting together apply each one once. While they run, the port accepts connections but no request gets an answer, `/healthz` included, so a probe times out; once the app has started, `/healthz` answers 503 until the worker has beaten once, a few seconds later. The container healthcheck allows 60 seconds before failures count. A migration that fails makes the process exit, so `docker compose logs app` tells you why. If another database session keeps a table locked (a `pg_dump` still running, a forgotten transaction), the app waits for it in attempts of a few seconds, so that a version still serving can go on between them, and exits after about 90 seconds with a message that says so. Nothing is left half applied: once that session ends, the next start applies the migrations. If the previous version keeps serving meanwhile (two instances, a rolling deploy), do not save changes in its panel until the new one is up: a save that crosses with a migration can fail and has to be repeated.

Stopping or replacing the app (`stop`, `restart`, `up` with a new image) takes no new requests and lets the answers in progress finish and be stored, for up to `BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS` (120 by default; an answer lasts as long as the model takes). With none in progress it stops at once. When that time runs out, the app itself cuts each answer still running: the call to the model is aborted, the answer so far is stored as incomplete (the widget shows it as such) and its cost is queued for settlement, and only then the connection closes; whatever is still open 5 seconds after that is closed. The process exits with code 143. Ten seconds after the signal it also closes any connection that is not being answered: idle ones, and requests whose headers or body never finished arriving (Node stops timing those out once the server closes), so a stalled client cannot hold the stop.

Those 10 seconds also cut an upload still arriving (a large PDF over a slow line). The orchestrator's own limit must be longer than the drain time, or it kills the process before the app can cut cleanly: **drain time + 30 seconds** (the app closes what is left 5 seconds after the drain, and exits). `stop_grace_period` in `docker-compose.yml` is 150 seconds, which matches the default; if you raise `BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS`, raise it by the same amount, and likewise in your own compose file or orchestrator (on Railway, `RAILWAY_DEPLOYMENT_DRAINING_SECONDS`).

Always name a version. Do not use `latest`: none is published.

## Rolling back

Set the previous version and the digest you recorded in `BUBBLECHAT_IMAGE` and run the same `pull` and `up -d --no-build`. Schema changes follow expand and contract: a release only adds what the previous one can ignore, and removals ship a release later, so the previous version starts against the newer schema. You do not restore the database for a normal rollback. Going back to an image from before migrations 0029 (queued uploads) and 0030 (staged catalogue imports) is safe for the data, since no catalogue row or document text is lost, but those two features are lost with it: the older app does not understand a `queued` document (a PDF or DOCX that was still waiting to be read stays queued for ever: delete it and upload it again) and cannot import a catalogue (`cat_imports.rows` no longer exists), and what an import in progress had staged is gone. Going back to the image before the 1.0.0 limits were lifted is safe; undoing their migrations by hand is not possible once a bot has a prompt over 20,000 characters or a stored answer over 50,000, because the old size checks would fail on them. Going back from 1.0.4 to 1.0.3 is safe for the data too, but a bot whose embedding model was changed in the panel stops answering from its documents (1.0.3 only reads vectors of the default model, and shows them as needing a reindex): either set the default model back on that bot before going back, which reindexes it, or run `reindex-knowledge --confirm` on 1.0.3, which embeds them with the default model. If you then roll forward to 1.0.4 again, the bot still has its other model in its Knowledge tab and those documents, now of the default model, are outdated once more (keyword answers only, «Needs reindex»): open the bot's Knowledge tab and either save its embedding model again, which reindexes them with it, or set it back to the default model, which needs no reindex. Reranker and provider settings are ignored by 1.0.3, and its panel shows a rerank call's purpose with no label. Going back from 1.0.6 to 1.0.5 is safe: 1.0.5 ignores the price and category of the catalogue rows and the derived version of each catalogue (migration 0041), and its agent searches as before. Saving a catalogue's Columns dialog on 1.0.5 drops the column roles, and its row edits and imports do not update the rows' price or category. Rolling forward to 1.0.6 needs nothing by hand: on start, a background job proposes the roles again for a catalogue that lost them and derives again the rows of every catalogue that 1.0.5 wrote (it compares each catalogue's version with the version its derived values belong to). Until the job has run, the price filters of those catalogues may miss or include the rows 1.0.5 changed. Going back from 1.0.8 to 1.0.7 is safe for the data: 1.0.7 ignores the bot's languages and default (the new columns of `bot_bots`), so its widget offers Spanish and English again, with the appearance's Spanish and English texts, which this release always keeps whole, and without the language button; the texts of the other languages and the contact form labels in them stay stored but unused. Saving a contact form on 1.0.7 drops its labels in the other languages (its editor sends only Spanish and English), and 1.0.7's Activity shows the change of a bot's languages by its code, `bot.update_languages`. Rolling forward again needs nothing by hand: the bots still have their languages, and a field whose label in a language was dropped shows the visitor the label of the bot's default language, or the English one, until the form is saved with it. Going back from 1.0.9 to 1.0.8 is safe for the data: 1.0.9 has no migration and keeps `app_appearances.languages`, which 1.0.8 still names. 1.0.8's widget shows the default launcher label and input placeholder, and saving an appearance on it keeps the custom ones stored. Going back from 1.2.0 to 1.1.2 is safe: 1.1.2 ignores the two columns that migration 0059 adds to the messages. A page left open with the 1.2.0 widget keeps working against it, but 1.1.2 does not recognise a repeated message: after a dropped connection or a failed reply, each send and each press of Retry may be stored, answered and paid for twice, until the page is reloaded. Going back from 1.1.2 to 1.1.1 is safe: 1.1.1 does not know the new warnings of a Word document nor the code of a contact marked Failed by the hourly check, so it may show them without a text. Going back from 1.1.1 to 1.1.0 is safe: 1.1.0 ignores the column that migration 0057 adds to the catalogues, and uses the corrected prices as they are; a row edited or imported on it gets its price read the old way until you upgrade again. Going back from 1.1.0 to 1.0.19 is safe: 1.0.19 ignores the tables and columns of migrations 0049 to 0056, shows no author for the documents created through the ingest API, and leaves the versions, ratings and timings saved meanwhile in the database, unused. Going back from 1.0.19 to 1.0.18 is safe: migrations 0047 and 0048 only add an empty column each, which 1.0.18 ignores, so the time saved during the time on it is not stored. Going back from 1.0.18 to 1.0.17 is safe: 1.0.18 has no migration, and 1.0.17's Activity shows the events of repaired URLs by their code, `agent.url_repaired`. Going back from 1.0.17 to 1.0.16 is safe: 1.0.17 has no migration, and 1.0.16 only stops repairing miscopied URLs in new answers. Going back from 1.0.16 to 1.0.15 is safe: 1.0.16 has no migration, and 1.0.15 shows a URL without link syntax as text again. Going back from 1.0.15 to 1.0.14 is safe: 1.0.14 ignores `bot_bots.image_hosts` (migration 0046), does not tell the assistant about pictures and shows the ones in stored answers as links, with a «!» before them. Going back from 1.0.14 to 1.0.13 is safe: 1.0.14 has no migration, and 1.0.13 shows a call recorded as `cancelled` as a failed one. Going back from 1.0.13 to 1.0.12 is safe: 1.0.13 has no migration, and 1.0.12 only answers `invalid` again for a missing required field of an alert. Going back from 1.0.12 to 1.0.11 is safe: 1.0.11 ignores the `alr_` tables of migration 0045, but it neither shows nor purges the alerts kept there, so upgrade again or delete them within their 90 days. Going back from 1.0.11 to 1.0.10 is safe: a tool with a `test` context field stops sending that key, and its editor shows the first value instead, which saving there would keep. Going back from 1.0.10 to 1.0.9 is safe for the data: migration 0044 drops `app_appearances.languages`, and 1.0.9 no longer names that column. A restore is for data loss, not for returning to an older version.

## Health and monitoring

`GET /healthz` answers `200` when the database responds and the worker has beaten in the last 3 minutes, and `503` otherwise. Nothing restarts the container because of it. Point an external probe (UptimeRobot or similar) at `https://chat.example.com/healthz` and send the alert to an address you read.

## Models and the providers that receive the text

You choose **models**; the app does not choose or restrict the **providers** that serve them. Every request to OpenRouter (chat, embeddings and analytics) carries `data_collection: "deny"`, and `zdr: true` for a bot with zero data retention. Among the providers that serve the model and pass those two filters, OpenRouter picks: there can be many (17 for one model in a test of this project), in any country.

**Restrict them before real visitors**, for the whole account, at [OpenRouter → Settings → Privacy](https://openrouter.ai/settings/privacy):

- **Account-Wide Allowed Providers** and **Account-Wide Ignored Providers** apply to every API request of the account ([provider selection](https://openrouter.ai/docs/guides/routing/provider-selection)). Check afterwards that each model you use still has a provider left: a request no provider satisfies fails.
- Zero data retention can be enforced there too. Enforced there or per bot, OpenRouter still allows "Safety Retention" endpoints, where **OpenRouter or the provider** may keep prompts and responses, flagged or not, only to detect, investigate and prevent abuse, **unless the account is set to "ZDR only"** (chosen apart for Google models and for the rest); self-serve accounts allow them by default. Without zero data retention they are eligible too: `data_collection: "deny"` is not the same as no retention ([zero data retention](https://openrouter.ai/docs/guides/features/zdr)).
- "ZDR only" does not remove one exception: OpenRouter announced that from 27 October 2026 it screens every request, zero data retention ones included, for child sexual abuse material, and may keep what it flags for human review, reporting and preservation required by law (not for general retention or training).
- A key pasted from **a client's own OpenRouter account** follows that account's settings, not yours: its allowed providers and its "ZDR only" are decided there, so set them there as well.

The providers you allow are the ones you declare, with their countries, in [`docs/legal`](../legal/README.md). **Without a restriction, any provider of the model may receive the text, transcripts included, in any country**: declare exactly that, and have a professional validate the transfer.

## AI cost and reconciliation

The app records the cost of each model call as OpenRouter reports it. Until a day is reconciled, that figure is an **estimate**. Every night at 02:30 UTC the app reconciles, for each client that has its own key, the complete UTC days among the last 30 that are still missing:

| The client's key | How it is reconciled |
| --- | --- |
| Created by the app (needs `OPENROUTER_MANAGEMENT_KEY`) | With OpenRouter's `GET /api/v1/activity` for that key, read with the management key. This is OpenRouter's API, not the panel's Activity page. |
| Pasted by you (client page → OpenRouter tab → Paste a key) | From the key's own running total (`GET /api/v1/key`). No management key needed. The day you paste it keeps its estimate. Use that key only in BubbleChat and only for that client: everything it spends is counted as theirs. |
| The instance key (`OPENROUTER_API_KEY`) | Never: those costs stay estimates. |

The management key can create and delete keys of your OpenRouter account, so treat it as a secret. Give it only what the app uses: when you create it, choose **Custom** access with API keys *Read & Write*, Activity *Read Only* and Generations *Read Only*, plus Workspaces *Read & Write* only if the app creates a workspace per client, and an expiration date you write down. To keep every client in one workspace, set `OPENROUTER_WORKSPACE_ID` to that workspace's id: each new client gets its key there, named `bubblechat <client id>`, and the key needs no access to workspaces. A budget on that workspace caps the whole instance, not one client, and counts any other key you keep in it. With it set, a new client's bots are unavailable until its account is ready; an existing client gets one with **Create its workspace and key** on its OpenRouter tab. If you remove the variable later, the accounts it created can no longer be reconciled. A day that cannot be reconciled is reported in the panel's Activity page, and the client's Spend tab says how many days of the month include an estimate. OpenRouter serves only the last 30 days, so fix a failing key before then.

## Infrastructure cost

BubbleChat can read each client's Railway usage and price it per client. It is optional: without it, each client can have a fixed monthly amount that you type in, or none.

**Connect it** in the panel (Settings → Railway) in one of two ways. They do not mix: with a workspace token connected the panel takes no project tokens, and with project tokens it takes no workspace token.

**Project tokens (recommended).** Railway has no read-only API token, but a project token can only act on its own project: a leaked one cannot touch BubbleChat's project or another client's. In Railway, open each client's project → **Settings → Tokens** and create a token for the environment you bill, usually production; then paste it in Settings → Railway under **Project tokens**. The app checks it by reading which project it belongs to, one day of that project's usage and the project's services, stores it encrypted, and from then on reads that project's usage every hour, from the first day of the previous month. Add one token per client project. If Railway does not let the token read the project's name, the project is listed by its id. Each token's status is listed on its own: when one fails, the others are still read. To renew a token, choose its project in the same form and paste the new one; the sync goes on from where it was. A token cannot be removed while a client is linked to its project. Whether a project token's usage includes the project's other environments has not been verified, so create it in the environment the client's usage runs in.

**A workspace token**, the alternative, with the workspace id. Create it in Railway under the workspace's settings → Tokens, for the workspace that holds the clients' projects. The app checks it by listing the projects and reading one day of usage, stores it encrypted, and from then on reads the usage of the whole workspace every hour, from the first day of the previous month.

Either way, the usage is stored per project and service, so linking or unlinking a project later also changes how past days are attributed. Prices are editable with an effective date; a change never touches a closed month.

**Treat a workspace token as powerful.** Railway has no read-only API token: a workspace token **can modify every project of the workspace**, including deleting services and variables, and BubbleChat's own project if it lives in that workspace. The app only reads usage and never stores a token anywhere but its encrypted column, but whoever gets the database and `BUBBLECHAT_SECRET_KEY` gets that power. Prefer project tokens; if you use a workspace token, keep the clients' projects in a **separate workspace** from the one that runs BubbleChat and create the token there.

**What the figure is.** It is the gross usage of the projects linked to the client, valued with the published Railway prices. The usage credit included in the Pro plan, and any project shared by several clients, are not split between clients: the monthly fee covers them. If you prefer not to connect Railway, set a **manual amount** for the client instead (EUR or USD, per month).

The tokens and the usage data are the only things this feature stores. To stop, remove the project tokens (unlink their clients first) or use Disconnect for a workspace token: either deletes the token and keeps the usage and the prices already stored.

## Exchange rates

OpenRouter and Railway charge in USD. The app converts with the European Central Bank's daily USD/EUR reference rate, downloaded at 15:30 and 21:30 UTC, with a few retries over the next minutes if the bank's service does not answer (and at start if one is missing). Nothing but a date range and the program's name and version is sent. A day without a published rate uses the last one before it; with no rate at all, the amounts that need conversion show as missing instead of being guessed. `ECB_API_URL` is optional and only changes where the rates are read from. Settings → Billing shows the latest rate with "Source: European Central Bank": the ECB publishes these rates **for information only**, so do not present a converted figure as the rate your bank or card applied.

## Monthly close and what the client sees

Set the currency, the OpenRouter fee, the default monthly fee and margin, and the tax wording in Settings → Billing; each client can override its fee and margin on its Spend tab. The `billing.close-month` job runs daily at 06:00 UTC and, **from day 3**, saves the previous month of every client billed in it that is still open. A closed month does not change when a price, a rate or a fee changes later. A month that cannot be closed (no exchange rate yet, or Railway usage not read past its last day, not read from its first day, or not priced) stays provisional, is reported in Activity and is tried again the next day. The job only looks at the previous month, so close a stuck one by hand with **Close now** on the client's Spend tab.

A month **Railway does not cover from its first day** does not close with it, by itself or by hand: Railway is read from the first day of the previous month of each (re)connection, and a gap of more than 62 days without a sync starts the coverage again. Its infrastructure and total show as missing, not as 0. If you know what it cost (from Railway's invoice), set the client's source to a **manual amount**, close the month with **Close now**, and then link its Railway projects again. **Recompute** adds a new revision with today's data (for example after a late reconciliation), keeps the earlier ones and changes what the client sees for that month.

A client user sees on their home page the month's total so far, a forecast and previous months, with no breakdown, labelled as an estimate and not an invoice, and with "Taxes not included" (the default) or "Taxes included". That setting only changes the wording: the app does not calculate taxes.

## Conversation analytics

Analytics is **off** until the admin pastes an OpenRouter model id in Settings → Analytics (clearing it turns it off again; existing analyses stay until their conversation is deleted). A cheap model is enough: `deepseek/deepseek-v4.1-flash-1017` is the one the project tested, with synthetic conversations ([ANA-D3](../cores/analytics.md)).

Read this before turning it on:

- It is one setting for the **whole instance**, with no switch per client or bot. Each transcript (the most recent messages that fit 100,000 characters) goes to that model through OpenRouter, with `data_collection: "deny"` and the bot's zero data retention setting. A bot with zero data retention needs a model that offers it, or its analyses fail. An archived client's conversations are not sent.
- Which provider receives a transcript is OpenRouter's choice unless you restrict the account's providers ([Models and the providers that receive the text](#models-and-the-providers-that-receive-the-text)) or set a provider in Settings → Analytics: **Prefer it** tries it first and lets OpenRouter use another, **Only this provider** never uses another (if it is down or does not qualify, the analysis fails and is retried later, 3 times at most). Every analysis request asks OpenRouter for `require_parameters`, so it only goes to providers that support its structured output. Do it before turning analytics on.
- It also analyses conversations whose last message is up to 7 days old. Agree it with each client and update the privacy texts in [`docs/legal`](../legal/README.md) first.
- A conversation is analysed after 30 minutes without messages (10 to 240, configurable), up to 100 per pass every 5 minutes, and 3 times at most.
- Its cost appears as "Analytics" in each client's breakdown and counts towards the bot's spend cap.
- The result only informs; it changes nothing. Deleting a conversation or a person deletes its analysis, and a daily job at 03:30 UTC removes those of conversations purged by retention.

## Operation commands

The image carries a few commands for operating the instance: running now what the scheduled jobs do on their own, and reindexing the knowledge. Run them in the app container, which has the configuration:

```sh
docker compose exec app node cli/purge-now.mjs --dry-run
```

| Command | What it does |
| --- | --- |
| `purge-now [--dry-run]` | The daily retention purge (03:15 UTC) now: deletes the conversations and contacts past their bot's retention period, the abandoned empty chat sessions and the [automation alerts](alerts.md) received more than 90 days ago. It keeps going until nothing is due or five minutes per kind pass; then it prints `complete=false` and you run it again. `--dry-run` only counts what would be deleted now. **A real run cannot be undone**: run the dry run first. |
| `reconcile-now [--client <uuid>] [--day YYYY-MM-DD]` | In this order: reconciles the spend of each client that has its own OpenRouter key (without `--day`, yesterday and the day before, UTC; `--day` is one of the last 30 complete UTC days), reads the Railway usage and fetches the missing ECB exchange rates. Without `--client`, every such client. A step that fails does not stop the next ones. A `skipped` line is not an error: it says why there was nothing to compare (for example `no_account`). |
| `reindex-knowledge [--bot <uuid>] [--confirm]` | Embeds again the knowledge documents that were embedded with another model (see below). Without `--confirm` it only counts them and estimates the tokens; with it, it queues them. No job does this on its own. |

### Reindexing the knowledge

The default embedding model is fixed in the code (`EMBEDDING_MODEL`), not a variable; a bot can use another one, set in its Knowledge tab, and changing it there reindexes that bot by itself. After upgrading to a version that changes the default, the documents of the bots that use it, embedded with the old one, stop answering to the meaning of a question until they are embedded again (their words still find them), from the text already stored: nobody has to upload a file again.

```sh
docker compose exec app node cli/reindex-knowledge.mjs
docker compose exec app node cli/reindex-knowledge.mjs --confirm
```

- **Cost.** The first run prints `documents`, `chunks`, `estimated_tokens` and `skipped`. Multiply the tokens by the model's price on OpenRouter; each client's documents are charged to its key. The estimate is rough and on the low side (about four characters per token, without headings or the overlap between chunks), and a retry pays again.
- With no document to reindex, the first run says `nothing to reindex` (still exit 0) instead of suggesting `--confirm`.
- **The server must be running with its job worker** (`BUBBLECHAT_WORKER_ENABLED` not off): `--confirm` only queues, the server processes the documents one after another and they show as Processing in the panel until then.
- A document with a newer version of the same name processing or failed is skipped and counted in `skipped`: retry or delete that version first. One whose reindex failed is taken again when you repeat the command.
- Until you run it, the panel marks each of those documents "Needs reindex" instead of "Ready" and shows a notice above the list, so nobody reads the silence of the search as a bug.
- Documents of paused and archived clients are included and charged like the rest, so that they still answer if the client comes back. A run that queues something shows in the panel's activity log.
- `queued` lower than `documents` (exit 1) loses nothing: those stay Processing and the server queues them again within about 90 minutes.

They print counts, ids and error codes, never personal data or secrets, and exit with:

- `0`: everything went well;
- `1`: some step failed. The lines on stderr say which, with a code and counts. `purge-now` prints `purge-now failed: purge_failed step=<conversations|leads|alerts> deleted conversations=N leads=N alerts=N`: the first step that failed and what was deleted anyway (the other steps still run); the underlying error code is in the panel's activity log. `reconcile-now` prints one line per failure;
- `2`: the command did not start: unknown or invalid arguments, invalid configuration, or the database or the job queue cannot be reached.

They are safe to run while the app and its job worker are running. Outside Docker, run `pnpm build:cli` and then `node dist/cli/<command>.mjs` with the same environment as the server.

## Recovering the admin

```sh
docker compose exec app node cli/reset-admin.mjs
```

It prints a temporary password once, ends every admin session and asks for a new password at the next sign-in.
