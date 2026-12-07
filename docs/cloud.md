# Scuttle Cloud

Scuttle Cloud (`apps/cloud`) is the optional multi-user server behind `https://api.usescuttle.com`.
It signs users in with an email and password or with GitHub, syncs non-secret settings across
devices, links remote machines through `scuttle pair`, and collects usage metrics. The app talks
to the official server and has no setting to change it. The local server reads a
`SCUTTLE_CLOUD_URL` environment override, which exists for development, E2E runs, and tests.

Wire shapes live in `packages/contracts/src/cloud.ts` and `cloudTelemetry.ts`. Every error body
is `{ "error": "<message>" }`.

## Authentication

| Credential      | Who holds it                                             | How it is sent                                                                                                       | Stored as    |
| --------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------ |
| Session token   | Scuttle desktop or web server after sign-in              | `Authorization: Bearer <token>`                                                                                      | SHA-256 hash |
| Browser session | The `/pair` and `/device` pages after GitHub sign-in     | `scuttle_session` cookie (HttpOnly, SameSite=Lax, Secure on https), accepted only with a same-origin `Origin` header | SHA-256 hash |
| Machine token   | A paired machine, in `~/.scuttle/cloud.json` (mode 0600) | `Authorization: Bearer <token>`                                                                                      | SHA-256 hash |

A machine token can only heartbeat and revoke its own environment. Session tokens and browser
sessions expire after 90 days without use; each use renews them.

### Email and password

`POST /v1/auth/password/signup` creates an account and `POST /v1/auth/password/login` signs in.
Both return a session token. Emails are trimmed and lowercased before they are stored or
compared, and each email has at most one account. Passwords must be 8 to 128 characters and are
stored as salted Argon2id hashes (`Bun.password`), with at most 4 hashes computed at once. On
sign-in, a wrong password and an unknown email get the same 401 body, and an unknown email still
runs a full hash check, so neither the reply nor its timing tells a caller whether an account
exists. Sign-up is different: a taken email answers 409, so sign-up does reveal that an address
is registered. Sign-up does not verify the address yet.

The desktop and web app reach these routes only through the local server's `/api/cloud/*`
routes, which hold the session token. GitHub sign-in uses the device-code flow. An email account
approves a `scuttle pair` code by entering it in **Settings → Cloud & Account**; the `/pair` web
page signs in with GitHub only, and says so.

### Hashed account id

`GET /v1/auth/me` also returns `accountHash`: lowercase hex HMAC-SHA256 of the account id, keyed
with `SCUTTLE_TELEMETRY_PEPPER`, or with a random 32-byte key that the server generates once and
keeps in its database when that variable is unset. The local server stores the hash with its
session and adds it to telemetry events while the user is signed in. The cloud keeps each hash
with a last-seen time for about 31 days and only reports counts of distinct hashes
(`scuttle_active_accounts`). Hashes never become metric labels. Telemetry is unauthenticated, so
the cloud cannot tell an issued hash from an invented one; the per-address cap on new hashes
bounds how far a sender can inflate the count.

### Settings sync

Settings sync is on by default for a new sign-in and can be turned off in **Settings → Cloud &
Account**. A state file from before auto-sync starts with it off. While it is on, the app syncs
at startup, after sign-in, and about 1.5 seconds after a synced preference changes. A newer
cloud snapshot replaces local settings unless they changed since this machine last synced; then
the local edit is pushed on top. Each request names the account the app expects, and the local
server refuses it when a different account is signed in.

## Endpoints

| Method and path                          | Auth                                                         | Body → response                                                                            |
| ---------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `GET /healthz`                           | none                                                         | `{ ok: true }`                                                                             |
| `GET /privacy`                           | none                                                         | `PRIVACY.md` as HTML                                                                       |
| `GET /install.sh`                        | none                                                         | `scripts/install.sh`, with this server as the default cloud URL                            |
| `GET /pair?code=`                        | browser session                                              | Page to approve a `scuttle pair` code                                                      |
| `GET /device?code=`                      | browser session                                              | Page to approve a desktop sign-in code                                                     |
| `GET /v1/auth/github/start?return=/path` | none                                                         | 302 to GitHub; `return` must be a relative path                                            |
| `GET /v1/auth/github/callback`           | OAuth `state` cookie                                         | Sets the browser session, 302 to `return`                                                  |
| `POST /v1/auth/device/start`             | none                                                         | → `DeviceStartResponse`                                                                    |
| `POST /v1/auth/device/poll`              | none                                                         | `DevicePollRequest` → `DevicePollResponse`                                                 |
| `POST /v1/auth/device/approve`           | user                                                         | `DeviceApproveRequest` → 204                                                               |
| `POST /v1/auth/password/signup`          | none, rate-limited                                           | `PasswordSignUpRequest` → `PasswordAuthResponse`; 409 when the email is taken              |
| `POST /v1/auth/password/login`           | none, rate-limited                                           | `PasswordSignInRequest` → `PasswordAuthResponse`; 401 on wrong email or password           |
| `GET /v1/auth/me`                        | user                                                         | → `AuthMeResponse` (user and `accountHash`)                                                |
| `POST /v1/auth/logout`                   | user                                                         | → 204, revokes this session                                                                |
| `DELETE /v1/account`                     | user                                                         | → 204, deletes the user, sessions, settings, and environments                              |
| `GET /v1/settings`                       | user                                                         | → `SettingsSnapshot`                                                                       |
| `PUT /v1/settings`                       | user                                                         | `PutSettingsRequest` → `SettingsSnapshot`, or 409 `SettingsConflict`                       |
| `GET /v1/environments`                   | user                                                         | → `EnvironmentList`                                                                        |
| `POST /v1/environments/pair/start`       | none, rate-limited                                           | `MachineInfo` → `PairStartResponse`                                                        |
| `POST /v1/environments/pair/poll`        | poll secret                                                  | `PairPollRequest` → `PairPollResponse`                                                     |
| `POST /v1/environments/pair/approve`     | user, rate-limited                                           | `PairApproveRequest` → `PairApproveResponse`                                               |
| `POST /v1/environments/:id/heartbeat`    | that environment's machine token                             | `HeartbeatRequest` → `HeartbeatResponse`                                                   |
| `DELETE /v1/environments/:id`            | owner, or that environment's machine token                   | → 204                                                                                      |
| `POST /v1/telemetry/events`              | none, rate-limited                                           | `TelemetryBatch` → 202 `TelemetryBatchResponse`; 400 on any unknown field, 413 over 64 KiB |
| `GET /metrics`                           | `SCUTTLE_CLOUD_METRICS_TOKEN` bearer, or loopback when unset | Prometheus text                                                                            |

## Pairing a machine

1. The machine runs `scuttle pair`. It posts its `MachineInfo` to `pair/start` and gets an
   8-character code such as `K7QD-3MXH`, a private poll secret, and an approve URL. The code
   lasts 10 minutes and works once.
2. The user enters the code in **Settings → Cloud & Account** (or opens the approve URL). The
   approve page shows the requesting machine's name, hostname, OS, and architecture. The
   signed-in user's `pair/approve` binds the pairing to their account.
3. The machine's next `pair/poll` mints its machine token, returns it once, and marks the
   pairing consumed. The CLI writes it to `~/.scuttle/cloud.json` with mode 0600 and sends a
   first heartbeat.

A pairing moves `pending → approved → consumed`. A pending code expires 10 minutes after it was
issued. An approved code stays redeemable for at least 5 minutes after approval, so a code
approved in its last second still pairs. Device sign-in codes follow the same rules. Wrong codes,
including lookups on the approve page, count against a per-user and per-IP limit, so guessing
codes is impractical.

## Rate limits

Limits are kept in memory per client address. An IPv6 client is keyed by its /64 prefix, since
one host usually owns a whole /64. Password sign-up and sign-in have their own per-address
limits, and every sign-in attempt also counts per email (10 per 10 minutes), so one account
cannot be guessed at from many addresses. Each answers 429 when exceeded. One address can register at most 5 new telemetry
installs and 10 new account hashes per hour; events past that still count toward the totals but
not toward active installs or accounts.

## Environments

An environment is `online` when its last heartbeat is under 90 seconds old. `scuttle connect`
heartbeats every 30 seconds in the foreground; `scuttle agent` runs the same loop in the
background. Each heartbeat reports whether a local Scuttle server answers on the machine. By
default both probe `http://127.0.0.1:4310`, where `scuttle serve` listens. Pass `--local-url` when
`serve` runs on another port or address.

## Deploying

Build the image from the repository root:

```sh
docker build -f apps/cloud/Dockerfile -t scuttle-cloud .
docker run -d -p 127.0.0.1:8787:8787 -v scuttle-cloud:/data --env-file cloud.env scuttle-cloud
```

| Variable                                   | Required       | Meaning                                                                                                                     |
| ------------------------------------------ | -------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `SCUTTLE_CLOUD_PUBLIC_URL`                 | yes            | Public origin, such as `https://api.usescuttle.com`                                                                         |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | for sign-in    | GitHub OAuth app; callback `<public URL>/v1/auth/github/callback`. Without them, GitHub sign-in answers 503                 |
| `SCUTTLE_CLOUD_DB_PATH`                    | no             | SQLite path, default `/data/cloud.sqlite` in the image                                                                      |
| `SCUTTLE_CLOUD_HOST`, `SCUTTLE_CLOUD_PORT` | no             | Listen address, default `0.0.0.0:8787` in the image                                                                         |
| `SCUTTLE_CLOUD_METRICS_TOKEN`              | in Docker      | Bearer token for `/metrics`. When unset, only an unproxied loopback peer may scrape, which a published Docker port never is |
| `SCUTTLE_CLOUD_TRUST_PROXY`                | behind a proxy | `1` to read the client IP from the last `X-Forwarded-For` hop. Set it behind a reverse proxy                                |
| `SCUTTLE_TELEMETRY_PEPPER`                 | no             | Key for account hashes, at least 32 characters. When unset, the server generates one and keeps it in its database           |

Behind a reverse proxy such as Caddy or nginx, set `SCUTTLE_CLOUD_TRUST_PROXY=1` and have the
proxy append the client address to `X-Forwarded-For`. Without it, every client shares the
proxy's address, so one busy client can rate-limit everyone and only 5 new telemetry installs
per hour count in total. The server logs a warning on the first proxied request when the
setting is off. Proxied requests are never local, so set `SCUTTLE_CLOUD_METRICS_TOKEN` too.

Import `apps/cloud/deploy/grafana-scuttle-cloud.json` into Grafana and pick your Prometheus data
source.
