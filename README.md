<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/hero-dark.svg" />
  <img src="docs/brand/hero-light.svg" alt="Scuttle" width="640" />
</picture>

**Local-first workspace for coding agents, in the browser and on the desktop.**

[Features](#features) · [Providers](#providers) · [Install](#install) · [Quick Start](#quick-start) · [Stack](#stack) · [Checks](#checks)

<br />

<img src="docs/screenshot.png" alt="Scuttle workspace showing an agent collaborating with its crew of workers" width="100%" />

</div>

Scuttle runs coding agents — **Claude Code**, **Codex**, **Antigravity**, **OpenCode**, **Muse Code**, **Grok Build**, **Devin**, and **Mistral Vibe** — directly on your own machine. Give an agent a task in plain words; it does focused work itself and brings in specialized workers for parallel work, routing simple tasks to lighter models and complex ones to stronger models. The server, its SQLite database, and every Git checkout stay local, and the same interface runs in a browser, inside the native desktop app, over SSH ([docs/ssh.md](docs/ssh.md)), or via [Scuttle Connect](docs/connect.md).

## Features

- **One inbox for what needs you.** The sidebar has four places: **Home**, **Work**, **Agents** and **Reviews**. Home lists the approvals, questions, paused runs, failures and pull requests waiting on you. Press `Ctrl+J` to jump there, `J` / `K` to move, and `A`, `E`, `R`, `X` or `H` to approve, reply, retry, reject or snooze. Everything else is in `Ctrl+K` / `Cmd+K`.
- **Work board.** See every task by state: queued, building, needs review, blocked or done, with its worktree and check results.
- **Agents and coding threads.** Chat with persistent **Agents** (conversational bots with their own instructions, memory, issue backlog, and multi-worker crews) or open focused **Threads**. Pick a project in the sidebar to see only its agents and threads. Settled threads tuck neatly at the bottom of the sidebar.
- **Visible multi-worker crews.** Give an agent a task in plain words. It does a single task itself and starts workers for independent tasks, reviews, or when you ask. Say "across 3 models" (or any number) and it splits the work evenly between that many workers, each on a different model, with related work kept together. Each worker gets a short key (for example `RELA-1`), reports progress inline and in the right-hand **Crew** rail, hands off messages directly in the conversation, and lets you inspect diffs or answer approvals in place.
- **Isolated worktrees.** Each worktree gets its own slot of 20 ports. Copied `.env` files have their ports, local URLs, databases, Redis index and Compose name moved to that slot, so parallel dev servers don't collide.
- **Run limits.** By default, Scuttle asks before a run exceeds $25, 60 turns or 3 review rounds. Up to 4 workers can run at once. Interrupted workers get up to 3 retries after a restart.
- **Reviews with proof.** Read a change in chapters, such as contracts, core logic and tests, then keep each hunk, reject it or send the agent a comment. Scuttle runs the project's own typecheck, lint and test commands and shows the results beside the findings.
- **Issues, Pull requests, and Skills.** Manage agent issues (with optional GitHub issue sync), review diffs and pull requests side by side, and browse, edit, or ask an agent to update shared skills across every installed harness.
- **Unified model picker & Model stack.** Search across every connected provider, pin favorites, tune reasoning effort per model, or pick a preset in **Settings → Model stack**. A gauge in the sidebar shows how much of each account's quota is used.
- **Context, Memory, Cost & Voice.** Track per-provider spend and token usage in **Settings → Usage**, manage instructions and agent memory in **Settings → Context & Memory**, inspect context compaction from the composer, jump anywhere with `Ctrl+K` / `Cmd+K`, and dictate prompts inline with live waveform transcription.
- **Multi-machine & MCP integration.** Link laptops, desktops, or headless servers with `scuttle pair` (see [docs/connect.md](docs/connect.md)), or let T3 Code, Claude Code, Codex, and Cursor message your Scuttle agents over MCP (see [docs/mcp.md](docs/mcp.md)).

## Providers

Configure and sign in to providers in **Settings → Providers** (supports multiple instances per provider, OAuth/browser flows, device codes, and API keys):

| Provider         | CLI / Binary | Auth & notes                                                                                                                                                                       |
| :--------------- | :----------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Claude Code**  | `claude`     | Sign in via `claude login` or Settings → Providers. Supports reasoning effort levels up to `max`.                                                                                  |
| **Codex**        | `codex`      | Sign in via `codex login` or Settings → Providers. Supports reasoning effort up to `xhigh`.                                                                                        |
| **Antigravity**  | `agy`        | Sign in with your Google account directly from Settings → Providers (`agy acp --login` with ACP OAuth).                                                                            |
| **OpenCode**     | `opencode`   | Uses your local OpenCode installation and configured upstream providers/models.                                                                                                    |
| **Muse Code**    | `muse`       | Run `muse login` or set `META_API_KEY`. Supports reasoning effort levels up to `max`.                                                                                              |
| **Grok Build**   | `grok`       | Run `grok login` or set `XAI_API_KEY` (also detects `cursor-agent` / `agent` aliases).                                                                                             |
| **Devin**        | `devin`      | Run `devin auth login` or save a Devin key (`DEVIN_API_KEY` / `WINDSURF_API_KEY`). Updated via `devin update`. Auto and Full select `dangerous` mode; Plan uses `normal`.          |
| **Mistral Vibe** | `vibe`       | Install via `uv tool install mistral-vibe`, then run `vibe --setup` or set `MISTRAL_API_KEY`. Reads `~/.vibe/.env` and `~/.vibe/config.toml`; Auto and Full pass `--auto-approve`. |

## Working with agents

### Ask a bot to create another agent

In a bot’s main thread, try: _“Create an agent called Release Editor. Draft short release notes from merged PRs, group changes by user impact, cite each PR, and never publish.”_ The bot writes reusable instructions and returns a link to the new agent.

The new agent stays in the same project on the same machine, starts idle, and inherits the creating bot’s model and local checkout unless you ask for another enabled model or a separate Git worktree. For a one-off assignment, ask for a worker instead.

### Ask a bot to add a project

Ask a bot or thread to add a project from an existing folder, a local Git checkout, or a Git remote — for example, _“Add a project from ~/code/app”_ or _“Clone owner/repo into ~/code/repo.”_ For a new empty folder, say so explicitly. Git clones stay local: Scuttle never syncs them or overwrites a non-empty folder.

### Analyze past conversations

Ask a bot or thread to review patterns, habits, recurring bugs, or earlier chats. Agents can page through thread history across projects, read messages or activity logs, and search with date, agent, and role filters using the `scuttle_thread_list`, `scuttle_thread_read`, and `scuttle_thread_search` MCP tools.

### Model stack

In **Settings → Model stack**, turn on routing and pick a preset. Each one shows the models it would use before you apply it, and **Restore previous stack** undoes it.

- **Best Quality** uses frontier models, reviewed by another vendor.
- **Stretch My Quotas** uses lighter workers, spread across your accounts.
- **Fast & Cheap** starts with small models and retries one tier up when checks fail.

**Advanced** sets each role by hand: the **Medium**, **High** and **Ultra** tiers, custom roles, 2–6 **Review** seats and 3–4 **Council** seats from different vendors. Agent overrides take precedence over project settings, then global defaults.

## Install

### Desktop app

- **Windows:** run `Scuttle_<version>_x64-setup.exe`, or install silently with PowerShell:
  ```powershell
  irm https://usescuttle.com/install.ps1 | iex
  ```
  The build is not code-signed, so SmartScreen warns once; choose **More info → Run anyway**.
- **macOS (Apple Silicon):** open the `.dmg`, drag **Scuttle** to `Applications`, then clear quarantine once (the build is not notarized):
  ```bash
  xattr -cr /Applications/Scuttle.app
  ```
- **Linux:** install the AppImage + launcher entry:
  ```bash
  curl -fsSL https://usescuttle.com/install.sh | sh
  ```
  Or run the `.AppImage` directly, or install the `.deb` with `sudo apt install ./Scuttle_<version>_amd64.deb`. Both update in-app via signed Tauri manifests.

### Standalone CLI (macOS / Linux)

Run Scuttle with one self-contained binary — no Bun, Node, or repository checkout needed:

```bash
curl -fsSL https://api.usescuttle.com/install.sh | sh
scuttle serve --open
```

`scuttle serve --open` runs the server with the web app embedded and opens it in your browser, signed in (`http://127.0.0.1:4310` by default). To sign in another browser, run `scuttle open`. State is stored in `~/.scuttle` and stops cleanly on Ctrl-C. To reach a machine over SSH without an account, see [docs/ssh.md](docs/ssh.md).

- Pass `--port 0` for an ephemeral port, `--state-dir <dir>` for another data directory, or `--host` to bind another interface (the connection is plain HTTP, so only do this on a network you trust). To use a host name of your own, such as a reverse proxy, set `SCUTTLE_ALLOWED_HOSTS`.
- Run `scuttle update` to update the binary on demand and restart any background service.
- Run `scuttle pair` once to link the machine in Scuttle Connect and install an auto-updating background service (see [docs/connect.md](docs/connect.md)).
- Run `scuttle mcp` to connect external MCP clients to your running Scuttle agents (see [docs/mcp.md](docs/mcp.md)).

To compile the CLI from source, run `bun run cli:build` (outputs `apps/cli/dist/scuttle`) or `bun run --cwd apps/cli build --all` for every release target.

## Quick Start

Requires [Bun](https://bun.sh/) `>= 1.4` and [Rust](https://rustup.rs/) `1.94.1` (auto-selected via `rust-toolchain.toml`). Building the desktop shell also requires the [Tauri v2 system prerequisites](https://v2.tauri.app/start/prerequisites/) (WebView2 on Windows, Xcode Command Line Tools on macOS, WebKitGTK 4.1 on Linux).

```bash
bun install
bun run dev           # starts @scuttle/server + @scuttle/web on http://127.0.0.1:5173
```

Run the Tauri desktop shell against the live-reloading dev servers:

```bash
bun run dev:desktop
```

Build and install or verify the desktop app locally (inside WSL, these build and install the native Windows app using Windows `bun` and `cargo`):

```bash
bun run desktop:compile          # build and install or update Scuttle Dev
bun run desktop:install          # build, install or update, and launch
bun run build:desktop            # build only; installers land in apps/desktop/artifacts
bun run desktop:verify           # build without installing, then E2E-test the bundled app
bun run desktop:uninstall        # remove Scuttle Dev (add --purge-data to remove its data)
```

Each desktop build stages the `scuttle-bun` sidecar, bundled `@scuttle/server`, built `@scuttle/web`, and bundled skills into `apps/desktop/src-tauri`, then runs `tauri build`.

### Platform notes & logs

- **Linux WebKit:** Scuttle requests hardware acceleration when a GPU render device is available. If the window flickers or renders blank, launch with `WEBKIT_DISABLE_COMPOSITING_MODE=1`.
- **Desktop logs:** Packaged builds write server output to `logs/server.log` (rotating one previous `server.1.log` at 5 MiB) inside the app data directory (`~/Library/Application Support` on macOS, `%LOCALAPPDATA%` on Windows, `$XDG_DATA_HOME` / `~/.local/share` on Linux).
- **Structured events:** Runtime log lines start with a UTC ISO 8601 timestamp followed by `[scuttle] event=`, recording turn lifecycles, worker stops/restarts, approval decisions, and bot wakeups using only event names, IDs, status codes, counts, and durations.

## GitHub & Issues

Scuttle does not require the `gh` CLI. Sign in under **Settings → Git**:

- **Sign in with GitHub** uses the OAuth device flow (enabled when `SCUTTLE_GITHUB_CLIENT_ID` or `SCUTTLE_GITHUB_OAUTH_CLIENT_ID` is set on the server).
- **Personal access token:** paste a `ghp_…` or `github_pat_…` token with `repo` scope; Scuttle validates it before saving.
- **Fallback:** if you don’t sign in, Scuttle uses your existing `gh auth login` session when `gh` is installed.

Saved credentials live in `git-forge-accounts.json` inside the data directory (mode `0600`), take priority over `gh`, and are never logged or returned by the API. With a login, you can browse and clone repositories from **Add project → GitHub** over HTTPS via a one-time credential helper (nothing is written to `.git/config`).

Projects whose `origin` remote is on GitHub automatically sync open issues read-only once signed in. Disable sync per project, or globally with `SCUTTLE_GITHUB_ISSUE_SYNC=off`.

## Limits & Reliability

The server reads these environment variables once at startup (set to `0` to disable):

| Variable                     | Default | Limits                                                                                                    |
| :--------------------------- | :------ | :-------------------------------------------------------------------------------------------------------- |
| `SCUTTLE_MAX_ACTIVE_WORKERS` | `12`    | Delegated workers active simultaneously across all projects. Additional spawns wait until one settles.    |
| `SCUTTLE_MAX_TURN_MINUTES`   | `240`   | Maximum active minutes per turn before Scuttle stops it (time waiting on you or a parent does not count). |

Each run also has its own limits. A run is a thread and every worker under it, counted from your last message:

| Limit           | Default | At the limit                                                |
| :-------------- | :------ | :---------------------------------------------------------- |
| Spend           | `$25`   | Running turns stop and Scuttle asks whether to continue.    |
| Turns           | `60`    | Nothing new starts and Scuttle asks whether to continue.    |
| Review rounds   | `3`     | The next review waits and Scuttle asks whether to continue. |
| Workers at once | `4`     | Extra workers wait in the queue.                            |

Spend is priced at API rates, even on a subscription. Change the limits with `PATCH /api/governance`. **Continue** gives the run a fresh budget. A worker limit above `4` in **Settings → Providers** also raises the per-run worker limit, unless you set that one yourself.

Stopping a parent thread cancels all child workers under it. When a worker reports PR work complete, Scuttle verifies a real diff, an open pull request, and passing checks (waiting up to 10 minutes for in-flight checks); otherwise the worker ends as `needs_review`. After a server restart, interrupted workers re-queue automatically (canceled if interrupted more than 3 times).

Scuttle budgets four logical cores and 6 GiB of memory per worker, automatically sizing the concurrent worker limit between 2 and 6 (override in **Settings → Providers** or via `SCUTTLE_MAX_ACTIVE_WORKERS`). Queued tasks start in order when capacity opens and CPU/memory pressure is below critical.

## Stack

| Workspace                 | Role & technologies                                                                                 |
| :------------------------ | :-------------------------------------------------------------------------------------------------- |
| `apps/web`                | React 19, React Compiler, Vite, TanStack Router, Tailwind CSS v4, Base UI, Motion                   |
| `apps/desktop`            | Tauri v2 desktop shell hosting `apps/web` with the bundled `scuttle-bun` sidecar and signed updates |
| `apps/server`             | Bun, Effect 4, SQLite (`bun:sqlite` WAL), WebSocket & HTTP RPC, provider adapters, MCP servers      |
| `apps/cli`                | Standalone compiled `scuttle` binary (`serve`, `pair`, `update`, `mcp`)                             |
| `apps/ios`                | Native Swift / SwiftUI iOS companion app (`ScuttleCore`, `ScuttleUI`)                               |
| `apps/site`               | Marketing and installer website (`usescuttle.com`)                                                  |
| `packages/contracts`      | Shared `effect/Schema` wire contracts and `DesktopBridge` interface                                 |
| `packages/client-runtime` | Shared connection supervisor, RPC client, and client domain store                                   |
| `packages/shared`         | Pure TypeScript utilities and branded IDs                                                           |
| `crates/scuttle-native`   | Rust workspace for performance-critical OS and native tasks                                         |

## Releasing

Merging into `main` never publishes a release. Releases start with `bun run release publish`:

1. Open a version bump PR (updates every workspace `package.json`, `apps/desktop/src-tauri/tauri.conf.json`, `apps/desktop/src-tauri/Cargo.toml`, `bun.lock`, and `Cargo.lock`):
   ```bash
   bun run release patch --dry-run   # preview the plan
   bun run release patch             # or minor, major, preminor, prerelease, 1.2.3
   ```
2. Merge that PR once CI is green.
3. Cut the release from `main`:
   ```bash
   bun run release publish
   ```

The **Cut Release** workflow validates versions, drafts the GitHub Release, builds every platform in parallel, installs and smoke-tests each artifact before upload, merges platform signatures into the Tauri updater manifest (`latest.json`), and publishes:

| Platform            | Release assets                                                                      |
| :------------------ | :---------------------------------------------------------------------------------- |
| Windows x64         | `Scuttle_<version>_x64-setup.exe` + `.sig`                                          |
| macOS Apple Silicon | `Scuttle_<version>_aarch64.dmg`, `Scuttle.app.tar.gz` + `.sig`                      |
| Linux x64           | `Scuttle_<version>_amd64.AppImage` + `.sig`, `Scuttle_<version>_amd64.deb` + `.sig` |
| CLI                 | `scuttle-*` binaries + `SHA256SUMS`                                                 |

Installed desktop apps and paired CLI services check for updates every 30 minutes and auto-update when idle (`SCUTTLE_AUTO_UPDATE=off` opts out). Provider CLIs can update the same way: turn on **Update provider CLIs automatically** under **Settings → Updates**. **Settings → Updates** switches between **Stable** (`releases/latest`), **Beta** (includes prereleases), and **Nightly** (the `nightly` branch). Versions with a prerelease suffix (`0.3.0-rc.1`) must be published as prereleases and never replace `releases/latest`.

### Nightly

Push to the `nightly` branch or select that branch when running **Release Nightly** manually. The active run finishes, and a newer run can replace a pending one. Each run builds the branch commit for all three desktop platforms. The rolling `nightly` prerelease keeps the previous build's files for apps that are mid-download.

Publishing uses the built-in GitHub token by default. When `nightly` changes `.github/workflows/*`, GitHub can block that token from creating or moving the tag. Set the optional `NIGHTLY_RELEASE_TOKEN` repository secret to a token with `contents: write` and `workflows: write` to allow those updates.

To build the current `origin/main` commit on Nightly, push it to the full branch ref.

```bash
git push origin origin/main:refs/heads/nightly   # the full ref, since a tag shares the name
```

CI stamps the version without committing it. With `0.15.0` in the repo, builds are `0.15.1-nightly.<run>.<YYYYMMDD>`, newer than `0.15.0` and older than `0.15.1`. The run number comes first so rerunning an older build after midnight cannot roll back the feed. After each stable release, bring the version bump into `nightly`, or its builds sort below that release.

### Rebuilds and signing

To rebuild a single platform for an already-published tag, run **Release Windows**, **Release macOS**, or **Release Linux** manually; it replaces that platform’s assets and signature in `latest.json`. Updater signing requires `TAURI_SIGNING_PRIVATE_KEY` (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if encrypted); signed/notarized macOS builds additionally use `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, and `APPLE_TEAM_ID`.

## Checks

```bash
bun run check          # fmt, lint, file-length, test-layout, tauri-safety, typecheck, test, rust:check
bun run check:fast     # parallel static checks + typecheck
bun run desktop:verify # compile desktop bundle and run every E2E scenario against it
```

On Windows, `bun run check` runs the unit test suite in WSL when the default distro has Bash, Bun, Git, and tar (because several tests exercise Unix signals, shell scripts, and symlinks), while builds, static checks, and Rust checks run natively on Windows. Set `SCUTTLE_NATIVE_TESTS=1` or run `bun run test` to execute tests natively on Windows.

Pull requests into `main` must pass the **CI** workflow (`Checks` and `Rust`). `main` requires pull requests and blocks force pushes and deletion.
