<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/hero-dark.svg" />
  <img src="docs/brand/hero-light.svg" alt="Scuttle" width="640" />
</picture>

**Local-first workspace for coding agents, in the browser and on the desktop.**

[Install](#install) · [Quick Start](#quick-start) · [Stack](#stack) · [Checks](#checks)

<br />

<img src="docs/screenshot.png" alt="A Scuttle bot splits a task across a crew of three workers and shows one worker's live test output" width="100%" />

</div>

Scuttle runs coding agents such as Claude, Codex, Copilot, Devin, Mistral Vibe and OpenCode on your own machine. Give a bot a task in plain words. It delegates the work to workers by default, sending simple tasks to a lighter model tier and complex ones to a stronger tier. Bot replies group short messages together. Select Activity above a reply to inspect the steps the bot took, or expand a file count to see the edits recorded for that turn. Each worker gets a key such as `RELA-1`, and you can open its thread or peek at its live output from the bot's reply. The server, its SQLite database and every checkout stay on your machine, and the same app runs in a browser or as the desktop app.

For [Devin CLI](https://docs.devin.ai/cli/index), run `devin auth login` in a terminal or save a Devin key in Settings. The CLI also inherits `DEVIN_API_KEY` and `WINDSURF_API_KEY`. Scuttle uses `devin update` for updates. Versions without `--json` stream plain text without session IDs, tool events or usage. Auto and Full access both select Devin's `dangerous` permission mode. Plan uses `normal`, which does not enforce read-only access.

For [Mistral Vibe](https://docs.mistral.ai/vibe/code/cli), install with `uv tool install mistral-vibe` or `curl -LsSf https://mistral.ai/vibe/install.sh | bash`, then run `vibe --setup` or save a Mistral API key (`MISTRAL_API_KEY`). Scuttle also reads `~/.vibe/.env` and `~/.vibe/config.toml`, discovers models from the Mistral API, and runs headless turns with `vibe -p ... --output streaming`. Auto and Full access pass `--auto-approve`. Scuttle updates it with `uv tool upgrade mistral-vibe`.

## Ask a bot to create another agent

In a bot’s main thread, try “Create an agent called Release Editor. Draft short release notes from merged PRs, group changes by user impact, cite each PR, and never publish.” The bot writes reusable instructions and returns a link to the new agent. Open the link and give it a first task, such as “Draft notes for changes since the last tag.”

The agent stays in the same project on the same machine. It starts idle and uses the creating bot’s model and the local checkout by default. You can request another enabled model or a separate Git worktree. For a single assignment, ask for a worker instead.

## Ask a bot to add a project

Ask a bot or ordinary thread to add a project from an existing folder, a local Git checkout, or a Git remote. Try “Add a project from ~/code/app” or “Clone owner/repo into ~/code/repo.” For a new empty folder, say so explicitly. Git clones stay local: Scuttle never syncs them or overwrites a non-empty folder. The reply includes the `projectId` for `scuttle_thread_launch`.

## Analyze past conversations

Ask a bot or thread to study patterns, habits, recurring issues, or earlier chats. Bots can page through all thread history across projects, read messages or full activity, and search user or assistant text with date, agent, and role filters using the `scuttle_thread_list`, `scuttle_thread_read`, and `scuttle_thread_search` MCP tools.

## Install

Run Scuttle on macOS or Linux with one binary. It needs no Bun, Node, or repository checkout:

```bash
curl -fsSL https://api.usescuttle.com/install.sh | sh
scuttle serve
```

`scuttle serve` runs the server with the web app built in and prints its URL, `http://127.0.0.1:4310` by default. It keeps its database in `~/.scuttle` and stops on Ctrl-C. Pass `--port 0` for a free port, `--state-dir <dir>` for another state folder, or `--open` to open a browser. `--host` binds another address. Scuttle has no login, so anyone who reaches a non-loopback address can use it. Run `scuttle update` to update the binary on demand (and restart the background service if running). To show the machine in Scuttle Connect, run `scuttle pair` once, which installs an always-on service that auto-updates when idle. See [docs/connect.md](docs/connect.md). To reach a machine over SSH without an account, see [docs/ssh.md](docs/ssh.md). To message your Bots from T3 Code, Claude Code, Codex, or another MCP client, see [docs/mcp.md](docs/mcp.md).

`bun run cli:build` compiles the binary for this machine into `apps/cli/dist/scuttle`, and `bun run --cwd apps/cli build --all` builds every release target.

## Quick Start

Requires [Bun](https://bun.sh/) `>= 1.4` and [Rust](https://rustup.rs/) `1.94.1` (auto-selected via `rust-toolchain.toml`). The desktop app is a [Tauri v2](https://v2.tauri.app/) shell, so it also needs the [Tauri system prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS (WebView2 on Windows, Xcode Command Line Tools on macOS, WebKitGTK 4.1 on Linux).

```bash
bun install
bun run dev
```

Run the Tauri desktop shell against the live-reloading dev servers:

```bash
bun run dev:desktop
```

Build the desktop app and install or update it in place. Rerun it to update. Inside WSL it builds and installs the native Windows app with the Windows `bun` and `cargo`.

```bash
bun run desktop:compile          # build and install or update Scuttle Dev
bun run desktop:install          # build, install or update, and launch
bun run build:desktop            # build only; installers land in apps/desktop/artifacts
bun run desktop:verify           # build without installing, then E2E-test the bundled app
bun run desktop:uninstall        # remove Scuttle Dev (add --purge-data to remove its data)
```

Each build stages the `scuttle-bun` sidecar (the running Bun), the bundled server, the web build, and the agent skills into `apps/desktop/src-tauri`, then runs `tauri build`. Windows produces one NSIS installer (`*_x64-setup.exe`), macOS a `.app` and `.dmg`, and Linux an `.AppImage` and `.deb`.

On Linux, Scuttle requests hardware acceleration when it can open a GPU render device. Otherwise WebKitGTK chooses the renderer at startup. If the window flickers or appears blank, launch with `WEBKIT_DISABLE_COMPOSITING_MODE=1` to disable accelerated compositing. Scuttle respects WebKit and Mesa software overrides. macOS and Windows use their native webview settings.

The packaged desktop app writes server output to `logs/server.log` in its app data directory. Scuttle keeps one previous log, `server.1.log`, with a 5 MiB limit per file. Look under `~/Library/Application Support` on macOS, `%LOCALAPPDATA%` on Windows, or `$XDG_DATA_HOME` (default `~/.local/share`) on Linux, then open the folder for your Scuttle app and channel.

Runtime event lines start with a UTC ISO 8601 timestamp followed by `[scuttle] event=`. They record turn starts and finishes (including turns a server restart interrupted), worker stops and restarts, approval decisions, and bot wakeups. These lines contain only event names, IDs, status and reason codes, counts, and durations.

## GitHub

Scuttle does not need the `gh` CLI. Sign in under **Settings → Git**:

- **Sign in with GitHub** uses the OAuth device flow. It appears when the server has an OAuth app client ID in `SCUTTLE_GITHUB_CLIENT_ID` (the older `SCUTTLE_GITHUB_OAUTH_CLIENT_ID` also works). The app needs device flow turned on.
- **Personal access token**: paste a `ghp_…` or `github_pat_…` token with `repo` scope. Scuttle checks it against GitHub before saving it.
- If you don't sign in, Scuttle uses your `gh auth login` session when `gh` is installed.

A saved sign-in takes priority over `gh`. Scuttle keeps the token in `git-forge-accounts.json` in its data directory, readable only by you (mode `0600`). It never returns the token over the API or writes it to logs.

With a login you can browse and clone your repositories from **Add project → GitHub**. Scuttle clones over HTTPS with a one-time credential helper, so the token never lands in `.git/config`.

### Issues

A project whose `origin` remote (or first remote) is on GitHub imports its open issues by itself once there is a login. The server then keeps them updated. Sync only reads from GitHub. Turn it off per project, or for the whole server with `SCUTTLE_GITHUB_ISSUE_SYNC=off`.

## Limits

Scuttle budgets four logical cores and 6 GiB of memory per worker for overlapping tests and typechecks. It uses the smaller whole-worker estimate, with an automatic limit of 2 to 6. Set a number in Settings > Providers > Workers to override it. Queued tasks start in order when a slot opens and CPU and memory pressure are below critical. After two minutes under critical pressure with no workers running, Scuttle admits one worker.

The server reads these environment variables once, at startup. Set one to `0` to turn its limit off.

| Variable                     | Default | Limits                                                                                                   |
| :--------------------------- | :------ | :------------------------------------------------------------------------------------------------------- |
| `SCUTTLE_MAX_ACTIVE_WORKERS` | auto    | Global worker cap. Settings > Providers overrides this. Excess workers queue in order.                   |
| `SCUTTLE_MAX_TURN_MINUTES`   | `240`   | Minutes one turn can work before Scuttle stops it. Time spent waiting for you or a parent doesn't count. |

Scuttle puts no cap on worker spend, worker turns, or review rounds. How much a crew does is up to you.

Stopping a thread also cancels every worker under it. When a worker says PR work is done, Scuttle checks for a real diff, an open pull request and passing checks, waiting up to 10 minutes for running checks. If it can't confirm them, the worker ends as `needs_review` instead of `completed`. After a server restart, interrupted workers are `queued` and resume as worker slots free up. A worker that restarts interrupt more than 3 times is canceled.

## Releasing

Merging into `main` never releases. A release starts when you run `bun run release publish`.

1. Open a version bump PR. This sets every workspace `package.json`, `apps/desktop/src-tauri/tauri.conf.json`, `apps/desktop/src-tauri/Cargo.toml`, `bun.lock`, and `Cargo.lock` to the next version:

   ```bash
   bun run release patch --dry-run   # show the plan
   bun run release patch             # or minor, major, preminor, prerelease, 1.2.3
   ```

2. Merge that PR after CI passes.
3. Cut the release from `main`:

   ```bash
   bun run release publish
   ```

   This starts the **Cut Release** workflow. It checks that every package has the version and drafts the GitHub Release with generated notes. Then it builds in parallel:

   | Platform            | Release assets                                                                          |
   | :------------------ | :-------------------------------------------------------------------------------------- |
   | Windows x64         | `Scuttle_<version>_x64-setup.exe` and its `.sig`                                        |
   | macOS Apple Silicon | `Scuttle_<version>_aarch64.dmg`, `Scuttle.app.tar.gz` and its `.sig`                    |
   | Linux x64           | `Scuttle_<version>_amd64.AppImage` and `.sig`, `Scuttle_<version>_amd64.deb` and `.sig` |
   | CLI                 | `scuttle-*` binaries and `SHA256SUMS`                                                   |

   Each platform installs and boots its build before uploading it. Cut Release then merges the platform signatures into the Tauri updater manifest `latest.json`, uploads it, and publishes the release.

Installed apps and paired CLI services check for new releases every 30 minutes and auto-update when idle (set `SCUTTLE_AUTO_UPDATE=off` to opt out). Desktop apps update in-place with signed Tauri updates; **Settings → Updates** picks a track: **Stable** follows `releases/latest`, and **Beta** also takes prereleases. Every release, stable or prerelease, ships its own `latest.json`.

A version with a prerelease suffix (`0.3.0-rc.1`) must be published as a prerelease, and the reverse; the workflows fail otherwise. Prereleases never become the latest release, so the Stable track keeps updating from the newest stable one.

To rebuild one platform of a published release, run **Release Windows**, **Release macOS**, or **Release Linux** by hand with its tag. The rebuild uploads new assets and swaps its new signature into that release's `latest.json`. Cut Release is the only way to publish a new release, because it writes `latest.json` once every platform has uploaded.

Releases need the `TAURI_SIGNING_PRIVATE_KEY` repository secret (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if the key is encrypted), which signs the updater artifacts. Pull request builds skip updater signing.

First install on Windows: run `Scuttle_<version>_x64-setup.exe`, or `irm https://usescuttle.com/install.ps1 | iex`, which runs it silently. The build is not code-signed, so SmartScreen warns once; choose **More info → Run anyway**.

First install on macOS: open the DMG, drag Scuttle to Applications, then clear the download quarantine once (the build is not notarized):

```bash
xattr -cr /Applications/Scuttle.app
```

To ship signed and notarized macOS builds instead, add the `APPLE_CERTIFICATE` (base64 `.p12`), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` (an app-specific password), and `APPLE_TEAM_ID` repository secrets. Without them the build signs ad hoc.

First install on Linux: `curl -fsSL https://usescuttle.com/install.sh | sh` installs the AppImage into `~/.local/share/scuttle/desktop` with a launcher entry. You can also run the AppImage directly, or install the `.deb` with `sudo apt install ./Scuttle_<version>_amd64.deb`. Both AppImage and `.deb` installs update in-app via signed Tauri manifests.

## Model stack

In **Settings → Model stack**, enable routing and choose a model and effort for each task role. Bot overrides take precedence over project settings, then global defaults. Unassigned roles use the bot's own model. Add a custom role with a name, a description of when to use it, and a model. Renaming it preserves its delegation key.

Exploration, Verification, Worker, Hard and Escalation share existing Nano, Small, Medium, Large and Max assignments respectively. Design keeps its assignment. XLarge stays visible when configured. Coding, Debugging, Kernel and ML have independent settings.

Review uses two to six distinct models. Council uses three or four distinct vendors at High effort or above. Order seats with Up and Down, then save. A single `review` uses the first Review seat when available. Use `panel` for all Review seats and `council` for Council.

## Stack

| Layer                            | Technologies                                                              |
| :------------------------------- | :------------------------------------------------------------------------ |
| Web (`apps/web`)                 | React 19, React Compiler, Vite, TanStack Router, Tailwind CSS v4, Base UI |
| Desktop (`apps/desktop`)         | Tauri v2 shell hosting the same SPA, with the server in a Bun sidecar     |
| Server (`apps/server`)           | Bun, Effect 4, SQLite (WAL), WebSocket and HTTP RPC                       |
| Native (`crates/scuttle-native`) | Rust workspace for performance-critical OS and native tasks               |

## Checks

```bash
bun run check
```

On Windows, `bun run check` runs the unit suite in WSL when the default distribution has Bash, Bun, Git, and tar. The tests use Unix signals, shell scripts, and symbolic links. The runner copies tracked and non-ignored untracked files into a temporary directory, installs dependencies from the frozen lockfile, and removes the copy after the run. Builds, static checks, and Rust checks stay on Windows. Set `SCUTTLE_NATIVE_TESTS=1` or run `bun run test` to exercise native Windows behavior.

Pull requests into `main` must pass the **CI** workflow (`Checks` and `Rust`). `main` accepts changes only through pull requests, and force pushes and deletion are blocked.
