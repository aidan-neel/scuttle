# Scuttle Cloud

Scuttle Cloud (`apps/cloud`) is the optional multi-user server behind `https://api.usescuttle.com`.
It signs users in with GitHub, syncs non-secret settings across devices, links remote machines
through `scuttle pair`, and collects anonymous usage metrics. Anyone can self-host it and point
Scuttle at it with `SCUTTLE_CLOUD_URL`.

Wire shapes live in `packages/contracts/src/cloud.ts` and `cloudTelemetry.ts`. Every error body
is `{ "error": "<message>" }`.

## Authentication

| Credential      | Who holds it                                             | How it is sent                                                                                                       | Stored as    |
| --------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------ |
| Session token   | Scuttle desktop or web server after sign-in              | `Authorization: Bearer <token>`                                                                                      | SHA-256 hash |
| Browser session | The `/pair` and `/device` pages after GitHub sign-in     | `scuttle_session` cookie (HttpOnly, SameSite=Lax, Secure on https), accepted only with a same-origin `Origin` header | SHA-256 hash |
| Machine token   | A paired machine, in `~/.scuttle/cloud.json` (mode 0600) | `Authorization: Bearer <token>`                                                                                      | SHA-256 hash |

A machine token can only heartbeat and revoke its own environment.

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
| `GET /v1/auth/me`                        | user                                                         | → `AuthMeResponse`                                                                         |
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
   signed-in user's `pair/approve` binds the pairing to their account.
3. The machine's next `pair/poll` mints its machine token, returns it once, and marks the
   pairing consumed. The CLI writes it to `~/.scuttle/cloud.json` with mode 0600 and sends a
   first heartbeat.

A pairing moves `pending → approved → consumed`, or to `expired` after 10 minutes. Wrong codes
count against a per-user and per-IP limit, so guessing codes is impractical.

## Environments

An environment is `online` when its last heartbeat is under 90 seconds old. `scuttle connect`
heartbeats every 30 seconds in the foreground; `scuttle agent` runs the same loop in the
background. Each heartbeat reports whether a local Scuttle server answers on the machine.

## Deploying

Build the image from the repository root:

```sh
docker build -f apps/cloud/Dockerfile -t scuttle-cloud .
docker run -d -p 127.0.0.1:8787:8787 -v scuttle-cloud:/data --env-file cloud.env scuttle-cloud
```

| Variable                                   | Required    | Meaning                                                                                                                     |
| ------------------------------------------ | ----------- | --------------------------------------------------------------------------------------------------------------------------- |
| `SCUTTLE_CLOUD_PUBLIC_URL`                 | yes         | Public origin, such as `https://api.usescuttle.com`                                                                         |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | for sign-in | GitHub OAuth app; callback `<public URL>/v1/auth/github/callback`. Without them, GitHub sign-in answers 503                 |
| `SCUTTLE_CLOUD_DB_PATH`                    | no          | SQLite path, default `/data/cloud.sqlite` in the image                                                                      |
| `SCUTTLE_CLOUD_HOST`, `SCUTTLE_CLOUD_PORT` | no          | Listen address, default `0.0.0.0:8787` in the image                                                                         |
| `SCUTTLE_CLOUD_METRICS_TOKEN`              | in Docker   | Bearer token for `/metrics`. When unset, only an unproxied loopback peer may scrape, which a published Docker port never is |
| `SCUTTLE_CLOUD_TRUST_PROXY`                | no          | `1` to read the client IP from `X-Forwarded-For` for rate limits                                                            |

Import `apps/cloud/deploy/grafana-scuttle-cloud.json` into Grafana and pick your Prometheus data
source.
