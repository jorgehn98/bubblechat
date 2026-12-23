# Deploying on Railway

This guide runs BubbleChat as two services in one Railway project: the app, from the published image, and Postgres with pgvector, from its own pinned image with a volume. It assumes you have read the variable table in [deploy.md](deploy.md#configuration), which says what each variable means; this page says where each value goes on Railway. Everything specific to Railway was checked against its documentation on 2026-12-09; Railway changes, so re-check the linked pages if something differs.

## Before you start

- A Railway project, with the region of its services set to **EU West Metal** (Amsterdam, `europe-west4-drams3a`) if your data must stay in the EU. The region is chosen per service under Settings → Scale → Regions, and a volume follows its service: changing the region later migrates the volume with downtime. Set it before the first deploy. [Regions](https://docs.railway.com/deployments/regions)
- A domain you control, for the public URL.
- A password manager. You will store the database passwords and `BUBBLECHAT_SECRET_KEY` there.
- The Railway CLI with an SSH key registered (`railway ssh` asks you to register one the first time). You need it once, to create the database role.
- The image version you want to run, normally the latest of the [releases](https://github.com/jorgehn98/bubblechat/releases). Release tags (`v*`) publish `ghcr.io/<owner>/bubblechat:<version>` (the `package.json` version without the `v`) and `:sha-<7 chars>`, for linux/amd64, only when CI passed for the commit, and never overwriting an existing version tag. There is no `latest`. Write down the image digest that the release's job summary prints next to the version you deploy: Railway's documentation does not describe image references by digest, so the version tag is what you enter, and the recorded digest lets you check what was pulled. If the package is private (GHCR creates it private on first publish), either make it public (GitHub → Packages → bubblechat → Package settings → Change visibility), which is the simplest option, or give Railway a dedicated token that has only `read:packages`, created for this purpose, stored in Railway as a secret and rotated now and then; it is not needed once the package is public. Private registry credentials need Railway's **Pro** plan. [Private registries](https://docs.railway.com/builds/private-registries)

Image auto-updates are opt-in on Railway (Settings → Source → Configure Auto Updates). Leave them off on both services: you decide when the version changes. On the app service they would also skip what an upgrade needs: the backup Railway takes before an auto-update covers the volumes of the service it updates, and the database's volume belongs to the other service; every BubbleChat release so far is a patch, so «patches only» filters nothing; and an update runs unattended, without anyone reading the release's upgrading notes. [Image auto-updates](https://docs.railway.com/deployments/image-auto-updates)

## 1. The database service

1. Add a service from a Docker image and name it, for example, `db`. The name decides its private address (`db.railway.internal`) and cannot be left to chance, because `DATABASE_URL` uses it. Use the pinned image:

   ```text
   pgvector/pgvector:1.0.0-pg19@sha256:982950097fbc56a7e66f3e2a064d767c7421bd58cf879d9ea1e4be403e2bb837
   ```

   This is the same reference as in `docker-compose.yml` and CI. Railway's documentation does not describe referencing an image by digest. If the service rejects the reference, use the tag `pgvector/pgvector:1.0.0-pg19` instead and accept that a tag can be rebuilt.
2. Set its region to EU West Metal (Settings → Scale → Regions) if you have not set the project default.
3. Add a volume to the service and mount it at **`/var/lib/postgresql`**. Railway's own Postgres template mounts `/var/lib/postgresql/data`, but Postgres 18 and newer images keep `PGDATA` in a versioned subdirectory of `/var/lib/postgresql` (the comment in `docker-compose.yml` says the same), so the volume must sit one level up.
4. Variables of the database service (the image reads them only when it initialises an empty volume):

   | Variable | Value |
   | --- | --- |
   | `POSTGRES_USER` | `postgres` |
   | `POSTGRES_PASSWORD` | A random superuser password (`openssl rand -hex 32`). Secret. Store it in your password manager. |

   You do not need `POSTGRES_DB`: the database comes from the SQL in step 2. Changing `POSTGRES_PASSWORD` later does not change the password already stored in the volume.
5. Do not add a public domain and do not enable a TCP proxy. The database is reached only through the private network.
6. Deploy it and wait for it to be running.

The pgvector image does not run the repository's init script on Railway, so you create the role, database and extensions by hand.

## 2. Create the role, the database and the extensions

The compose setup runs `docker/postgres/init/10-bubblechat.sh` once. This is the same SQL, by hand, with one difference: the password of the application role is never written in the SQL. `psql` prompts for it (`\password`), hashes it on your side with SCRAM before sending it, and it never reaches the server logs.

Generate the password first (URL-safe, because it goes into `DATABASE_URL`) and keep it in your password manager:

```sh
openssl rand -hex 32
```

Open a shell in the database service and start `psql` as the superuser. An interactive `railway ssh` gives you the terminal that the password prompt needs:

```sh
railway link          # the project and environment, once
railway ssh --service db
psql -U postgres -d postgres
```

(`--service`, `--project` and `--environment` select the target; `railway ssh -- <command>` runs one command instead of a shell. See the [CLI reference](https://docs.railway.com/cli/ssh).) The container's local socket accepts the superuser without a password. In `psql`, paste this first block:

```sql
\set HISTFILE /dev/null
\set ON_ERROR_STOP on

\c template1
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

\c postgres
CREATE ROLE bubblechat LOGIN NOSUPERUSER;
```

Then, on its own, set the password. `psql` asks for it twice without echoing it; paste the generated value:

```sql
\password bubblechat
```

Then paste the rest:

```sql
CREATE DATABASE bubblechat OWNER bubblechat;

\c bubblechat
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

SELECT extname, extversion FROM pg_extension WHERE extname IN ('vector','pg_trgm');
```

The check must list both extensions (at the time of writing `vector` 1.0.0 and `pg_trgm` 1.6). Then `\q` and exit the shell. Why each piece:

- `\set HISTFILE /dev/null` comes first so that `psql` does not save this session's lines in a history file inside the container.
- The app connects as `bubblechat`, a role without superuser rights that owns the `bubblechat` database. It must not be the superuser.
- `vector` is not a trusted extension, so a role without superuser rights cannot create it; the first migration only creates the extensions if they are missing, so it succeeds once they exist.
- The init script also creates them in `template1`, so databases created later start with them. The app only needs `bubblechat`, so that step is optional here; it keeps both setups the same.
- The init script gives the role `CREATEDB` for the integration tests. A production database does not run them, so it is left out.

To change the password later, start `psql` the same way and run `\password bubblechat` again, then update `DATABASE_URL` on the app service and redeploy it.

## 3. The app service

1. Add a service from the image `ghcr.io/<owner>/bubblechat:<version>`. Always a version tag; never `latest`. Set its region to EU West Metal. Add registry credentials (the dedicated `read:packages` token) only if the package is private.
2. Variables of the app service. The last column marks what belongs in your password manager.

   | Variable | Value | Secret |
   | --- | --- | --- |
   | `DATABASE_URL` | `postgres://bubblechat:<app password>@db.railway.internal:5432/bubblechat` | yes |
   | `BUBBLECHAT_PUBLIC_URL` | `https://chat.example.com`: the real public origin | no |
   | `BETTER_AUTH_URL` | The same value | no |
   | `BUBBLECHAT_SECRET_KEY` | `openssl rand -base64 32` | yes |
   | `BETTER_AUTH_SECRET` | `openssl rand -base64 32` | yes |
   | `ADMIN_EMAIL` | The admin's email | no |
   | `ADMIN_PASSWORD` | 12 to 128 characters. Creates the admin on the first start; after that it is validated at every start but never used, so it cannot be removed, and you can replace it with any other random 12+ character value once you have signed in and changed the password | yes |
   | `OPENROUTER_API_KEY` | Optional | yes |
   | `OPENROUTER_MANAGEMENT_KEY` | Optional: [per-client keys and their reconciliation](deploy.md#ai-cost-and-reconciliation) | yes |
   | `OPENROUTER_WORKSPACE_ID` | Optional: one OpenRouter workspace for every client's key | no |
   | `BUBBLECHAT_CLIENT_IP_HEADER` | Set after the check in [Client IP](#client-ip-and-its-verification) | no |

   Notes:
   - The *Details* dialog of Railway's staged changes shows variable values in clear text: do not take screenshots or share your screen while it is open.
   - `BUBBLECHAT_PUBLIC_URL` must be exactly the origin people use (scheme, host, port). Otherwise every upload in the panel is refused with 403 (the `Origin` check) and redirects go to the wrong host. Set it to your custom domain before the first deploy; the healthcheck does not depend on it.
   - `db` in the URL is the name you gave the database service. The private address works with the app's driver as written: the postgres.js driver connects without TLS by default, so do not add `?sslmode=require` (this image has no TLS) and there is no need for `sslmode=disable` either.
   - Do not set `PORT` or `HOSTNAME`. Railway injects `PORT` and the image's server listens on it; the image sets `HOSTNAME=0.0.0.0`, so the server listens on every IPv4 interface. Railway's environments created after 2025-10-16 resolve `*.railway.internal` to IPv4 and IPv6; older ones resolve to IPv6 only, so use a recent environment. [Private networking](https://docs.railway.com/networking/private-networking)
   - Do not set `BUBBLECHAT_WORKER_ENABLED`: the single app process runs the job queue and writes the heartbeat `/healthz` checks.
3. Healthcheck: in the service settings set the path to `/healthz` and the timeout to at least **120 seconds** (`RAILWAY_HEALTHCHECK_TIMEOUT_SEC` does the same; Railway's default is 300 s). The first start applies the migrations, and no request gets an answer until they are done, `/healthz` included; then `/healthz` answers 503 until the worker has beaten once. Railway uses the healthcheck only while a deploy goes live, not to monitor it afterwards: see [monitoring](#monitoring). [Healthchecks](https://docs.railway.com/deployments/healthchecks)
   Also give the old deployment time to finish: Railway kills it right after `SIGTERM` by default (0 seconds), which cuts any answer being written. Set the service variable `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` to `150`: the app waits up to `BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS` (120 by default) for the answers in progress, then cuts what is left, storing each partial answer as incomplete, and exits. The draining time must be that value plus 30 seconds, so raise both together; with nothing in progress the app exits at once. [Deployment teardown](https://docs.railway.com/deployments/deployment-teardown)
4. Keep the CDN **off** for this service (it is off by default). The widget's answers are streamed; with the CDN on, cacheable responses are buffered and compressed. Railway never buffers or compresses `text/event-stream`, but this route's content type is `text/plain; charset=utf-8`, so the rule that protects it is "no CDN". The route also sends `Cache-Control: no-store, no-transform` and `X-Accel-Buffering: no`. HTTP requests may run up to 15 minutes while data flows and are closed after 5 minutes without data. A turn has no time limit of its own, so one that runs longer than that (a reasoning model that stays silent for more than 5 minutes, or an answer that takes more than 15) is cut by Railway: the app sees a visitor who left and stores what was written as an incomplete answer. [Specs and limits](https://docs.railway.com/networking/public-networking/specs-and-limits)
5. Deploy. Watch the logs: validation, migrations, queue start, admin creation. Then open the public URL, sign in as the admin and change the password when asked.

## Custom domain

In the app service: Settings → Networking → Custom Domain, enter `chat.example.com`. Railway shows a `CNAME` record and a `TXT` record; create **both** at your DNS provider. Without the `TXT` record the domain answers 404. Railway then issues a Let's Encrypt certificate automatically. If the domain sits behind Cloudflare's proxy, set Cloudflare's SSL mode to **Full**; Railway says Full (Strict) does not work as intended there. [Working with domains](https://docs.railway.com/networking/domains/working-with-domains)

Do not generate Railway's own `*.up.railway.app` domain for the app, and delete it if it exists: it answers without passing through Cloudflare (or whatever sits in front of your custom domain), so it is a way round any protection or rate limiting you put there.

Railway always sends `X-Forwarded-Proto: https`. The app decides about HTTPS from `BUBBLECHAT_PUBLIC_URL`, not from that header: with an `https` public URL it sends `Strict-Transport-Security: max-age=31536000` (one year, no `preload`) on panel pages, uses `__Secure-` session cookies and marks the theme cookies `Secure`. API routes, static assets and `/healthz` do not carry HSTS from the app.

## Client IP and its verification

The sign-in limit (10 attempts per address every 5 minutes) and the widget limits need each visitor's real address. Behind Railway's edge, the TCP peer is the edge, not the visitor, so without further setup every visitor shares one counter: ten failed sign-ins from anyone lock out everyone for five minutes.

Railway documents `X-Real-IP` as carrying the client address. It does not document `X-Forwarded-For`, and nothing in its documentation says that a client-sent `X-Real-IP` is overwritten. Trusting a header that a client can forge removes the limit entirely, so check it instead of assuming:

1. Set `BUBBLECHAT_CLIENT_IP_HEADER=x-real-ip` on the app service and redeploy.
2. From your machine, send 11 failed sign-ins, each with a different forged `X-Real-IP`:

   ```sh
   for i in $(seq 1 11); do
     curl -s -o /dev/null -w "%{http_code}\n" -X POST https://chat.example.com/api/auth/sign-in/email \
       -H 'Content-Type: application/json' -H 'Origin: https://chat.example.com' \
       -H "X-Real-IP: 203.0.113.$i" \
       -d '{"email":"nobody@example.com","password":"not-the-password"}'
   done
   ```

   If Railway replaces the header with the real address, all eleven count against your own address and the **11th answers 429** (the first ten answer 401). If it never answers 429, each forged value counted as a different visitor: the header is spoofable.
3. If the test passed, also check that the header does arrive on a request that does not forge it. A request without a usable address makes every `/api/widget` route fail with 500 and the app logs `widget.client_ip_missing`. Run:

   ```sh
   curl -s -o /dev/null -w "%{http_code}\n" -H 'Origin: https://chat.example.com' https://chat.example.com/api/widget/config
   ```

   A 403 means the address was resolved (the request fails later because no appearance is named). A 500, together with `widget.client_ip_missing` in the service logs, means the address did not arrive as a valid IP; the 429 of step 2 then only showed every visitor sharing one counter, so the header is not usable.
4. The failed sign-ins count against your own address for 5 minutes (the counter is stored in the database), so you cannot sign in from it meanwhile, and a repeat of the test has to wait.

**Behind Cloudflare's proxy** the picture changes. Railway's `X-Real-IP` is then Cloudflare's address, not the visitor's, so every visitor shares the limit; the test above would pass (and the limit works) but it limits all visitors together. Cloudflare's own `CF-Connecting-IP` is not an answer on Railway: it is only safe when the origin accepts connections from Cloudflare's ranges alone, and Railway offers no way to enforce that (anyone who reaches Railway's edge directly, for example through the `*.up.railway.app` domain, can send the header with any value). If you need per-visitor limits, serve the custom domain DNS-only (not proxied) and verify `X-Real-IP` as above; if you keep Cloudflare's proxy, accept the shared limit and leave `BUBBLECHAT_CLIENT_IP_HEADER` unset.

If the test fails, remove `BUBBLECHAT_CLIENT_IP_HEADER`. The options left, from what the app supports:

- `BUBBLECHAT_TRUSTED_PROXIES` only helps if the edge appends the client address to `X-Forwarded-For` **and** you know the address the edge connects from, so you can list it. Railway documents neither. Verify it the same way (forge an `X-Forwarded-For` value per request and expect the 11th to answer 429), and list the real peer address only; never a range that includes clients.
- With neither variable, the app takes the TCP peer (rewritten into `X-Forwarded-For` by the preload the image starts with). Nothing can be forged, but every visitor shares the edge's address: the sign-in lock-out above applies, and the widget limits are shared by all visitors of the instance. That is safe but coarse, and fine for a small instance.

## Monitoring

Railway's healthcheck only gates a deploy. Add an external probe (UptimeRobot or similar) on `https://chat.example.com/healthz` with an alert to an address you read. `/healthz` answers 200 only when the database responds and the worker has beaten in the last 3 minutes.

## Backups

Volume backups protect against data mistakes; they do not protect against deleting the volume or the service, and Railway recommends a logical dump (`pg_dump`) as an extra layer. A restore creates a new volume (named by the backup date), mounts it at the same path and leaves the previous one unmounted; it works only within the same project and environment. Scheduled and manual backups need the **Pro** plan. [Volume backups](https://docs.railway.com/volumes/backups), [Postgres backups and restores](https://docs.railway.com/guides/postgres-backups-restores)

**Enable only the daily and the weekly schedule, and leave the monthly one off.** Railway keeps daily backups 6 days, weekly 27 days and monthly 89 days. The privacy texts in [`docs/legal`](../legal/procedimiento-derechos-y-brechas.md#después-de-restaurar-una-copia) tell clients that deleted data can stay in backups up to 27 days, and a monthly backup would keep it for 89. If you choose a longer retention on purpose, update the legal texts to match first.

Any extra `pg_dump` you keep must follow the same 27 days: rotate it within that time, write it readable only by you (`umask 077`) and encrypt it before it leaves the host. From your machine, the dump arrives over SSH and can be encrypted as it arrives, so the plain file never exists. This example encrypts to a GPG public key whose private half stays in your password manager; `age` works the same way:

```sh
#!/usr/bin/env bash
# pipefail: a failed pg_dump or SSH session must not leave an empty "backup" and still rotate.
set -euo pipefail
umask 077
out=bubblechat-$(date +%F).dump.gpg
railway ssh --service db -- pg_dump -U postgres -Fc bubblechat |
  gpg --batch --yes --trust-model always --encrypt --recipient backups@example.com -o "$out.tmp"
mv "$out.tmp" "$out"
find . -name 'bubblechat-*.dump.gpg' -mtime +24 -delete     # only after a good dump; at least 25 days old
```

Run it once a day and no dump reaches 27 days. If it fails or does not run for some days, nothing is rotated either: delete by hand the dumps that reach the limit.

Railway runs piped commands without a terminal, so the dump arrives clean. If it does not, write the dump to a file inside the container and copy it out with `scp` ([Railway's SSH page](https://docs.railway.com/cli/ssh) describes it), deleting the file in the container afterwards. Do not keep manual Railway backups longer than 27 days either.

**Keep `BUBBLECHAT_SECRET_KEY` in a password manager, apart from any backup.** The secret headers of lead webhooks are encrypted with it; a restored volume without the same key cannot decrypt them, and there is no key rotation in v1.

### Test a restore

Do this before you rely on the backups, and again after changing the setup.

1. Railway restores only within the same project and environment, so the test runs on the real database service: do it before launch, or in a quiet moment. From the service's Backups tab restore the latest backup. The restore mounts a new volume at the same path and leaves the previous one unmounted, so you can mount it back if something goes wrong.
2. Redeploy the app so it reconnects, with the same `BUBBLECHAT_SECRET_KEY` it always had. It must become healthy.
3. Prove a stored secret still decrypts: in the panel, open the contact form page of a bot whose webhook has a secret header, and use the test send. The destination must receive the sample lead with that header. A failure with `secret_unreadable` means the key does not match the data.
4. Write down how long the restore took, and delete the unmounted volume you no longer need, within the 27 days.

After any restore, data you erased or purged after the backup date is back: follow the section "Después de restaurar una copia" of the [rights and breaches procedure](../legal/procedimiento-derechos-y-brechas.md#después-de-restaurar-una-copia) (in Spanish): run the purge again, repeat the erasures made after the backup date, and tell the client. Two daily jobs purge on their own: conversations and leads past each bot's retention period at 03:15 UTC, and events and audit entries older than 12 months at 03:17 UTC. A person is erased from the panel's Privacy page (`/privacy`, admin only).

## Infrastructure cost

BubbleChat can read each client's Railway usage and price it per client. It is optional: without it, each client can have a fixed monthly amount that you type in, or none.

**Connect it** in the panel (Settings → Railway) in one of two ways. They do not mix: with a workspace token connected the panel takes no project tokens, and with project tokens it takes no workspace token.

**Project tokens (recommended).** Railway has no read-only API token, but a project token can only act on its own project: a leaked one cannot touch BubbleChat's project or another client's. In Railway, open each client's project → **Settings → Tokens** and create a token for the environment you bill, usually production; then paste it in Settings → Railway under **Project tokens**. The app checks it by reading which project it belongs to, one day of that project's usage and the project's services, stores it encrypted, and from then on reads that project's usage every hour, from the first day of the previous month. Add one token per client project. If Railway does not let the token read the project's name, the project is listed by its id. Each token's status is listed on its own: when one fails, the others are still read. To renew a token, choose its project in the same form and paste the new one; the sync goes on from where it was. A token cannot be removed while a client is linked to its project. Whether a project token's usage includes the project's other environments has not been verified, so create it in the environment the client's usage runs in.

**A workspace token**, the alternative, with the workspace id. Create it in Railway under the workspace's settings → Tokens, for the workspace that holds the clients' projects. The app checks it by listing the projects and reading one day of usage, stores it encrypted, and from then on reads the usage of the whole workspace every hour, from the first day of the previous month.

Either way, the usage is stored per project and service, so linking or unlinking a project later also changes how past days are attributed. Prices are editable with an effective date; a change never touches a closed month.

**Treat a workspace token as powerful.** Railway has no read-only API token: a workspace token **can modify every project of the workspace**, including deleting services and variables, and BubbleChat's own project if it lives in that workspace. The app only reads usage and never stores a token anywhere but its encrypted column, but whoever gets the database and `BUBBLECHAT_SECRET_KEY` gets that power. Prefer project tokens; if you use a workspace token, keep the clients' projects in a **separate workspace** from the one that runs BubbleChat and create the token there.

**What the figure is.** It is the gross usage of the projects linked to the client, valued with the published Railway prices. The usage credit included in the Pro plan, and any project shared by several clients, are not split between clients: the monthly fee covers them. If you prefer not to connect Railway, set a **manual amount** for the client instead (EUR or USD, per month).

With a workspace token, set its workspace to the one that holds the client projects, not the one that holds the BubbleChat app and its database, unless you accept the risk above. With project tokens, never create one in BubbleChat's own project: only the clients' projects are billed. The optional `RAILWAY_API_URL` variable only exists to point the app at a test server; leave it unset.

The management key, the exchange rates, the monthly close and the conversation analytics work the same on Railway: see [AI cost and reconciliation](deploy.md#ai-cost-and-reconciliation), [Exchange rates](deploy.md#exchange-rates), [Monthly close](deploy.md#monthly-close-and-what-the-client-sees) and [Conversation analytics](deploy.md#conversation-analytics).

## Upgrading and rolling back

Upgrade **one version at a time**, reading each version's «Upgrading» notes in the [CHANGELOG](../../CHANGELOG.md): a rollback without restoring the database is only guaranteed one release back, so going from 1.0.5 to 1.0.8 in one step leaves 1.0.5 unable to start on the newer schema.

1. Take a manual backup of the database service's volume (Pro) or a `pg_dump`. Wait for every `pg_dump` to finish, scheduled ones included, before you deploy: a dump keeps every table locked against schema changes while it runs, and the old deployment is still serving while the new one migrates.
2. In the app service, change the image to the new version tag and deploy. The new container applies pending migrations under a Postgres advisory lock before it serves and the healthcheck holds the old deployment until it is healthy. If another database session keeps a table locked, the new container waits for it in attempts of a few seconds, which can slow the old deployment down meanwhile, and exits after about 90 seconds with a message in its log: nothing is left half applied, so let that session end and deploy again. Do not save changes in the panel until the new deployment is live: a save on the old one that crosses with a migration can fail and has to be repeated.
3. Rollback: use Railway's rollback to the previous deployment, which restores the previous image and variables. The window depends on the plan: Free/Trial 24 hours, Hobby 72 hours, Pro 120 hours. After that, set the previous version tag by hand. Migrations follow expand and contract ([decision 0011](../decisions/0011-topologia-railway-por-cliente.md)), so the previous version starts against the newer schema; you do not restore the database to roll back. [Deployment actions](https://docs.railway.com/deployments/deployment-actions)

These steps can be scripted against Railway's [public API](https://docs.railway.com/integrations/api) with a project token of the production environment: `volumeInstanceBackupCreate` on the database's volume instance, then `serviceInstanceUpdate` with `source.image` and `serviceInstanceDeployV2` on the app service, then wait for the deployment's status and check `/healthz` and the version on `/source`. A project token can change anything in its environment (Railway has no read-only tokens), so keep it in a password manager and out of CI. Manual backups count against the retention promised in the legal texts: delete them within 27 days.

## Operation commands

`purge-now`, `reconcile-now` and `reindex-knowledge` run in the app service, like `reset-admin` below:

```sh
railway ssh --service <app-service> -- sh -c 'cd /app && node cli/purge-now.mjs --dry-run'
railway ssh --service <app-service> -- sh -c 'cd /app && node cli/reconcile-now.mjs'
railway ssh --service <app-service> -- sh -c 'cd /app && node cli/reindex-knowledge.mjs'
```

What each one does, its options and its exit codes (0 all well, 1 a step failed, 2 it did not start) are in [the Docker guide](deploy.md#operation-commands). They are safe to run while the app and its job worker are running. A real `purge-now` cannot be undone: run it with `--dry-run` first. As with `reset-admin`, they need the service's variables in the shell.

`reindex-knowledge` is for after an upgrade that changes the embedding model: as above it only counts and estimates the tokens, and with `--confirm` it queues the documents for the app's job worker, which must be running. Read [Reindexing the knowledge](deploy.md#reindexing-the-knowledge) first: it costs money on each client's OpenRouter key.

## Recovering the admin

```sh
railway ssh --service <app-service> -- sh -c 'cd /app && node cli/reset-admin.mjs'
```

It prints a temporary password once, ends every admin session and the panel asks for a new password at the next sign-in. The command needs the service's variables in the shell; if they are missing, use an interactive `railway ssh` session instead.
