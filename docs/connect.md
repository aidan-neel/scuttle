# Scuttle Connect

Scuttle Connect is the optional hosted service behind `https://api.usescuttle.com`. It signs users
in with an email and password or with GitHub, syncs non-secret settings across devices, links
remote machines through `scuttle pair`, and collects usage metrics.

Signed-in desktop profiles automatically pair with Connect. Stable and Dev have separate workspaces
and store their machine tokens in `cloud.json` beside their respective databases. A profile that
already owns an automatic pairing in `~/.scuttle/cloud.json` keeps it. Setting `SCUTTLE_HOME`
explicitly selects that folder for the pairing.

The Scuttle Connect server implementation lives in the private `aidan-neel/scuttle-connect`
repository rather than this repository. The desktop app, web app, local server, and CLI here talk
to `https://api.usescuttle.com` using the wire contracts in `packages/contracts/src/cloud.ts` and
`packages/contracts/src/cloudTelemetry.ts`. The app has no UI setting to change the server URL; for
development, E2E runs, and tests, the local server and CLI read `SCUTTLE_CONNECT_URL` (falling back
to `SCUTTLE_CLOUD_URL` if set).

Every error body is `{ "error": "<message>" }`.

## Keep Desktop online after quitting

On the machine you want to reach, turn on **Keep this machine online** in **Settings → Backend**
or **Settings → Environments**. The switch starts a per-user service for the installed profile.
Scuttle reconnects to it when you open the app. Turning it off returns the server to the app.
Switching restarts the server, so finish active work first. The separate window setting only
controls whether closing the window leaves the app in the tray or menu bar.

- macOS starts the LaunchAgent at sign-in. Logs are in `~/Library/Logs/Scuttle/`.
- Linux uses a systemd user service. Scuttle tries to enable lingering so the service can run
  before sign-in and after logout. If the user bus is unavailable, the unit stays on disk.
  Open Scuttle in a systemd login session to retry. Check logs with
  `journalctl --user -u scuttle-desktop.service` (Dev uses `scuttle-desktop-dev.service`).
- Windows starts a hidden launcher at sign-in using the current user's Run key. Select the
  Windows backend to enable it. Turn the service off before switching to WSL.

The service is off by default. It needs an awake machine with a network connection. **Running**
describes the local service. Remote access also requires a signed-in, linked profile.
Fixed development servers do not offer this service.

## Authentication

| Credential      | Who holds it                                         | How it is sent                                                                                                       | Stored as    |
| --------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------ |
| Session token   | Scuttle desktop or web server after sign-in          | `Authorization: Bearer <token>`                                                                                      | SHA-256 hash |
| Browser session | The `/pair` and `/device` pages after GitHub sign-in | `scuttle_session` cookie (HttpOnly, SameSite=Lax, Secure on https), accepted only with a same-origin `Origin` header | SHA-256 hash |
| Machine token   | A paired machine, in its `cloud.json` (mode 0600)    | `Authorization: Bearer <token>`                                                                                      | SHA-256 hash |

A machine token can only heartbeat and revoke its own environment. Session tokens and browser
sessions expire after 90 days without use; each use renews them.

### Email and password

`POST /v1/auth/password/signup` creates an account and `POST /v1/auth/password/login` signs in.
Both return a session token. Emails are trimmed and lowercased before they are stored or compared,
and each email has at most one account. Passwords must be 8 to 128 characters and are stored as
salted Argon2id hashes. On sign-in, a wrong password and an unknown email get the same 401 body so
neither the reply nor its timing reveals whether an account exists. On sign-up, a taken email
answers 409.

The desktop and web app reach these routes only through the local server's `/api/cloud/*` routes,
which hold the session token. GitHub sign-in uses the device-code flow. An email account approves a
`scuttle pair` code by entering it in **Settings → Connect & Account**; the `/pair` web page signs
in with GitHub only.

### Hashed account id

`GET /v1/auth/me` also returns `accountHash`: lowercase hex HMAC-SHA256 of the account id, keyed
with a server-side secret that only Scuttle Connect holds. The local server stores the hash with
its session and adds it to telemetry events while the user is signed in. Scuttle Connect keeps each
hash with a last-seen time for about 31 days and only reports counts of distinct hashes. Hashes
never become metric labels.

### Settings sync

Settings sync is on by default for a new sign-in and can be turned off in **Settings → Connect &
Account**. A state file from before auto-sync starts with it off. While it is on, the app syncs at
startup, after sign-in, and about 1.5 seconds after a synced preference changes. A newer remote
snapshot replaces local settings unless they changed since this machine last synced; then the local
edit is pushed on top. Each request names the account the app expects, and the local server refuses
it when a different account is signed in.

### Project sync

While settings sync is on, the local server also syncs projects that have a Git `origin` remote.
Each project's id comes from its normalized remote, such as `github:owner/repo`, so the same repo
on two machines is one synced project. The remote URL is sent with any user name, password, token,
query, and fragment removed. Local paths never leave the machine. `file://` remotes are never sent.

The app syncs at startup, when a git-backed project is added, and whenever the Cloud projects list
or the Scuttle Connect tab of Add project opens. A project removed from Scuttle Connect stays removed: the app keeps a
tombstone and never pushes that repo again unless it is added on this machine after the removal.
Removing a project from Scuttle Connect never deletes local files.

**Install on this machine** clones a synced project with `git clone -- <url> <folder>`, with no
prompts and a 10-minute limit, into a folder inside the home folder or beside an existing project.
A folder that already holds a clone of the same remote is linked instead of cloned. When the Scuttle
Connect server has no `/v1/projects` routes yet, the app shows "Project sync needs the latest Scuttle
Connect server." and everything else keeps working.

## Endpoints

| Method and path                          | Auth                                       | Body → response                                                                             |
| ---------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `GET /healthz`                           | none                                       | `{ ok: true }`                                                                              |
| `GET /privacy`                           | none                                       | `PRIVACY.md` as HTML                                                                        |
| `GET /install.sh`                        | none                                       | `scripts/install.sh` for this server                                                        |
| `GET /pair?code=`                        | browser session                            | Page to approve a `scuttle pair` code                                                       |
| `GET /device?code=`                      | browser session                            | Page to approve a desktop sign-in code                                                      |
| `GET /v1/auth/github/start?return=/path` | none                                       | 302 to GitHub; `return` must be a relative path                                             |
| `GET /v1/auth/github/callback`           | OAuth `state` cookie                       | Sets the browser session, 302 to `return`                                                   |
| `POST /v1/auth/device/start`             | none                                       | → `DeviceStartResponse`                                                                     |
| `POST /v1/auth/device/poll`              | none                                       | `DevicePollRequest` → `DevicePollResponse`                                                  |
| `POST /v1/auth/device/approve`           | user                                       | `DeviceApproveRequest` → 204                                                                |
| `POST /v1/auth/password/signup`          | none, rate-limited                         | `PasswordSignUpRequest` → `PasswordAuthResponse`; 409 when the email is taken               |
| `POST /v1/auth/password/login`           | none, rate-limited                         | `PasswordSignInRequest` → `PasswordAuthResponse`; 401 on wrong email or password            |
| `GET /v1/auth/me`                        | user                                       | → `AuthMeResponse` (user and `accountHash`)                                                 |
| `POST /v1/auth/logout`                   | user                                       | → 204, revokes this session                                                                 |
| `DELETE /v1/account`                     | user                                       | → 204, deletes the user, sessions, settings, and environments                               |
| `GET /v1/settings`                       | user                                       | → `SettingsSnapshot`                                                                        |
| `PUT /v1/settings`                       | user                                       | `PutSettingsRequest` → `SettingsSnapshot`, or 409 `SettingsConflict`                        |
| `GET /v1/projects`                       | user                                       | → `CloudProjectsSnapshot`, tombstones included                                              |
| `POST /v1/projects/sync`                 | user                                       | `SyncCloudProjectsRequest` → `CloudProjectsSnapshot`; newer `updatedAt` or `deletedAt` wins |
| `PUT /v1/projects/:id`                   | user                                       | `CloudProject` → `CloudProject`                                                             |
| `DELETE /v1/projects/:id`                | user                                       | → 204, keeps a tombstone with `deletedAt`                                                   |
| `GET /v1/environments`                   | user                                       | → `EnvironmentList`                                                                         |
| `POST /v1/environments/pair/start`       | none, rate-limited                         | `MachineInfo` → `PairStartResponse`                                                         |
| `POST /v1/environments/pair/poll`        | poll secret                                | `PairPollRequest` → `PairPollResponse`                                                      |
| `POST /v1/environments/pair/approve`     | user, rate-limited                         | `PairApproveRequest` → `PairApproveResponse`                                                |
| `POST /v1/environments/:id/heartbeat`    | that environment's machine token           | `HeartbeatRequest` → `HeartbeatResponse`                                                    |
| `POST /v1/environments/:id/updates`      | owner                                      | → `RequestEnvironmentUpdateResponse`; asks that machine to update everything                |
| `DELETE /v1/environments/:id`            | owner, or that environment's machine token | → 204                                                                                       |
| `POST /v1/telemetry/events`              | none, rate-limited                         | `TelemetryBatch` → 202 `TelemetryBatchResponse`; 400 on any unknown field, 413 over 64 KiB  |

## Pairing a machine

1. The machine runs `scuttle pair`. It posts its `MachineInfo` to `pair/start` and gets an
   8-character code such as `K7QD-3MXH`, a private poll secret, and an approve URL. The code
   lasts 10 minutes and works once.
2. The user enters the code in **Settings → Connect & Account** (or opens the approve URL). The
   approve page shows the requesting machine's name, hostname, OS, and architecture. The
   signed-in user's `pair/approve` binds the pairing to their account.
3. The machine's next `pair/poll` mints its machine token, returns it once, and marks the
   pairing consumed. The CLI writes it to `~/.scuttle/cloud.json` with mode 0600 and sends a
   first heartbeat.

A pairing moves `pending → approved → consumed`. A pending code expires 10 minutes after it was
issued. An approved code stays redeemable for at least 5 minutes after approval, so a code
approved in its last second still pairs. Device sign-in codes follow the same rules.

## Environments

A linked environment is an execution host: a machine with its own Scuttle server that runs agents
and threads. Agents run only on your machines; Scuttle Connect syncs your account and conversation
history. A machine is `online` when its last heartbeat is under 90 seconds old. Each heartbeat
reports whether a local Scuttle server answers on the machine.

### The always-on service

After approval, `scuttle pair` installs and starts a background service that runs
`scuttle service run`. That command serves Scuttle at `http://127.0.0.1:4310` and heartbeats every
30 seconds until it gets SIGTERM. Pass `--no-service` to `scuttle pair` to only save the
credentials.

| Platform | Service                                                             | Logs                                      |
| -------- | ------------------------------------------------------------------- | ----------------------------------------- |
| Linux    | systemd user unit `~/.config/systemd/user/scuttle-connect.service`  | `journalctl --user -u scuttle-connect -f` |
| macOS    | launchd agent `~/Library/LaunchAgents/com.usescuttle.connect.plist` | `~/Library/Logs/Scuttle/connect.log`      |
| Windows  | Not supported yet. Keep `scuttle service run` open in a terminal.   | The terminal                              |

The systemd unit uses `Restart=always`, `RestartSec=3`, and `StartLimitIntervalSec=0`, and is
wanted by `default.target`. Pairing also runs `loginctl enable-linger` so the service starts at
boot and keeps running after logout. When that needs privileges, `scuttle pair` prints the
`sudo loginctl enable-linger <user>` command instead. When there is no systemd user manager, such
as in a container, the unit is still written and pairing still succeeds. The launchd agent uses
`RunAtLoad`, `KeepAlive`, and `ThrottleInterval=5`. It runs in the `gui/<uid>` domain, so on macOS
the service runs only while that user is logged in to the desktop. On a headless Mac, turn on
automatic login.

The service carries over `PATH`, `SCUTTLE_HOME` when set, and `SCUTTLE_CONNECT_URL` when the
machine paired with a server other than `https://api.usescuttle.com`.

The service stays up through outages:

- Failed heartbeats (DNS, network, 5xx) retry after 5, 10, 20, then 30 seconds, each spread by
  ±20%. The first success returns to the normal cadence.
- It waits in 5-second steps and compares the wall clock, so after sleep it heartbeats within
  5 seconds of waking instead of finishing the old wait.
- A revoked token, or a missing pairing, makes it wait for new credentials instead of exiting, so
  the supervisor does not restart it in a loop. It tries a revoked token again every 15 minutes,
  and switches to new credentials as soon as `scuttle pair --force` saves them.
- When port 4310 is taken, it retries the bind every 30 seconds and meanwhile reports whichever
  server answers there.

`scuttle service install|uninstall|status|restart` manages the service. `scuttle status` shows
it next to the pairing, and `scuttle unpair` stops and removes it before deleting the credentials.

`scuttle connect` runs the same heartbeat loop in the foreground, and `scuttle agent` runs it in
the background until logout. Neither is needed while the service runs. Both probe
`http://127.0.0.1:4310`; pass `--local-url` when `scuttle serve` runs on another port or address.
While the service runs, it holds port 4310, so `scuttle serve` needs another `--port`.

### Updating every machine

Each heartbeat carries an `updates` report: the Scuttle update the machine has not installed
yet, and the state of its latest update run. **Update everywhere** in Scuttle calls
`POST /api/updates/everywhere` on the local server. That server starts its own update run, then
calls `POST /v1/environments/:id/updates` for each other linked machine that reports a pending
update, runs an older Scuttle, or runs a build too old to send a report. `GET /api/updates/fleet`
returns the same overview without starting anything.

Connect returns the request as `updateRequest` in that machine's next heartbeat response, and keeps
returning it until the machine reports a finished run with the same id. The machine runs one update
at a time and ignores a request id it already started. A run never touches provider CLIs, which are
updated from **Settings → Updates**. It updates Scuttle itself:

- **Standalone CLI (`scuttle service run`, `scuttle serve`)**: downloads the platform binary and
  `SHA256SUMS` from GitHub Releases, verifies the SHA-256 checksum, atomically replaces the
  executable, and (under `scuttle service run`) waits for active turns to finish before exiting so
  `systemd` or `launchd` immediately relaunches on the new version. You can also run `scuttle update`
  locally.
- **Desktop app**: sets `installApp` in the overview and `/api/updates/auto-install`. The native
  Tauri updater polls `/api/updates/auto-install` directly (even when hidden to the tray/menu bar),
  forces a fresh manifest check if needed, downloads the signed update, and installs it as soon as
  no turns are active.

Packaged CLI services and desktop apps also check for new Scuttle releases every 30 minutes and
auto-update when idle (desktop apps pre-download immediately and restart once idle and unfocused or
hidden). Set `SCUTTLE_AUTO_UPDATE=off` to disable background auto-updates.

**Settings → Updates → Update provider CLIs automatically** is off by default. Once on, the same
30-minute check also updates each enabled provider CLI that has a newer version, one at a time and
only while no turn or approval is active. A turn that starts on a provider during its update waits
for the update to finish. Scuttle leaves a CLI alone when it can't write to its folder, when it
belongs to another npm, or when a prerelease is installed. A failed update is tried again after 24
hours or when a newer version is out.

### Projects, bots, and threads on a linked machine

A project, bot, or thread can be bound to a linked environment. `null` (the default) means
**This machine**. `POST /api/projects`, `POST /api/agents`, and `POST /api/threads` accept an
optional `environmentId`. A project on a linked machine takes an absolute path for that machine
(`/home/you/repo`, `~/repo`, or `C:\repo`); Scuttle checks only its format, not this disk. A bot
runs where its primary thread runs and defaults to its project's environment.

Threads and bots that need no code folder use the **No project** folder. `POST /api/projects/scratch`
with an optional `environmentId` returns that machine's one scratch project (`isScratch: true`) and
creates it the first time. Its folder is `~/.scuttle/scratch`, or `scratch` inside
`SCUTTLE_DATA_DIR` on this machine when that is set. Scratch threads always run locally in that
folder and never need Git.

To move a conversation, send `POST /api/threads/:id/environment-move`. A bot moves with its primary
thread. Orchestrators work across machines, so they stay on theirs.

| Field                 | Meaning                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| `targetEnvironmentId` | Required. Use a linked environment ID or `null` for **This machine**.                              |
| `targetProjectId`     | Choose a project on the linked machine. Takes precedence over `targetCwd`.                         |
| `targetCwd`           | Choose an existing folder on the destination machine.                                              |
| `discardRemoteWork`   | Set to `true` to continue here from the last saved summary while the other machine doesn't answer. |

The answer's `kind` is `moved`, `queued`, `cancelled` or `unchanged`. During a turn the move is
queued and runs when the turn ends. Send the machine the thread is on now to cancel it. If a queued
move fails, the thread stays where it is and its `pendingEnvironmentMove.failure` says why. Send the
same request to try again.

`GET` on the same path says what the move leaves behind: running workers, uncommitted files,
unpushed commits and queued messages with attachments. It also counts schedules with a webhook, lists
the Git hosts of watched pull requests and says whether the thread triages issues. The answer is
`unreachable` when the machine that has the thread doesn't answer.

Scuttle matches projects by Git origin when you omit the destination project and folder.
A scratch thread uses the destination's **No project** folder. The thread keeps its ID and takes its
history, a handoff note and its queued messages along. Files, uncommitted changes and the attachments
of queued messages stay on the source machine.

Running workers stay on the machine they run on. Their results, questions and approvals reach the
lead on its new machine, and it can message, steer and cancel them there. While the two machines
can't reach each other, the workers show as **Unreachable** and catch up on reconnect.

Schedules bound to the thread and its pull request watches move with it, in the same steps, so only
the machine that runs the thread acts on them:

- A schedule that comes due while the thread is busy or moving waits, then runs once.
- A webhook keeps its address on the machine that made it. That machine checks each delivery and
  passes it on, so it has to stay online. The sender gets a 503 when the thread's machine doesn't
  answer or a move is under way.
- Pull request watches use the new machine's sign-in to GitHub or GitLab. Without one they wait.
- Issue triage uses the issues and GitHub sync of the project on the new machine.
- If you continue without a machine that is offline, the thread's schedules start again from what
  this machine last knew. One that came due in between skips to its next time. A one-time schedule
  runs here once the other machine confirms it didn't run it.

Schedules of the project that aren't bound to the thread, and the pull request watches of its
workers, stay on the source machine.

The machine that starts a move drives it. The destination first saves a copy that doesn't run. Then
the source lets go in one step, and only then does the copy start. If the connection drops before
the source lets go, the conversation stays there. If it drops after, Scuttle keeps trying to start
the copy, also after a restart, and takes the conversation back if the destination lost it. If you
continue without a machine that is offline, it lets go when it is back, and its workers then report
to the new machine. If that machine had already passed the conversation on, the one that has it now
lets go.

Both machines need a version of Scuttle that lists `lead-handoff` in `GET /api/capabilities`. A move
to or from an older one is refused before anything changes.

Agents move threads with the `scuttle_thread_handoff` MCP tool. An agent can move its own thread, for
example when you tell it "I'm about to leave, move this to my workstation". The move is queued and runs
when the agent's turn ends. The tool's `message` then starts the next turn on the new machine. The last
call before the turn ends decides the target and the message, and canceling the move drops the message.
Another thread moves right away and must not be in a turn. A worker can't move its own thread.

| Status | When                                                                      |
| ------ | ------------------------------------------------------------------------- |
| 400    | Unknown environment, invalid folder, an orchestrator, or an older machine |
| 404    | No such thread                                                            |
| 409    | A concurrent change                                                       |
| 503    | A required machine is unavailable                                         |

In the app, the Scuttle Connect account owns the synced agents, threads, and conversation history,
while each machine runs its own Scuttle server. The sidebar shows one unified Agents and Threads
list across This machine and every linked host, with no environment switcher. A host label appears
only when more than one machine is linked; local rows carry no label, online remote hosts show the
host name, and offline hosts show a `CloudOff` mark and open the synced copy read-only. Clicking a
row opens the canonical `/threads/$threadId` or `/bots/$agentId` route. Row actions dispatch to
that row's host controller when it is live, or to the Scuttle Connect cloud record
(`updateCloudThread`, `updateCloudAgent`, `deleteCloudThread`, `deleteCloudAgent`) when the host is
offline; Move to another machine works for both live and offline synced items.

**Settings → Environments** lists This machine first and then each linked machine with its
Online/Offline badge, platform, version, Direct or Relay route (or last seen time), live agent and
thread counts, an Update button when the host reports an update, and Unpair for linked machines.
Unpairing revokes the machine token; synced agents and threads stay in the account and can be moved
to another machine. In guest mode the list still shows This machine with a Sign in action.

The composer tray shows an environment pill beside the project once you sign in to Scuttle Connect,
or whenever the thread or bot already runs on a linked machine. On Home, the pill picks the machine
a new thread starts on and the project picker lists only that machine's projects. In a thread or
bot, picking another machine opens the move dialog with that machine chosen. A bot's profile shows
the same picker.
