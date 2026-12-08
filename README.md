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

Scuttle runs coding agents such as Claude, Codex, Copilot and OpenCode on your own machine. Give a bot a task in plain words. It plans the work, hands parts to a crew of workers, and wakes up when they finish. Each worker gets a key such as `RELA-1`, and you can open its thread or peek at its live output from the bot's reply. The server, its SQLite database and every checkout stay on your machine, and the same app runs in a browser or as the desktop app.

## Install

Run Scuttle on macOS or Linux with one binary. It needs no Bun, Node, or repository checkout:

```bash
curl -fsSL https://api.usescuttle.com/install.sh | sh
scuttle serve
```

`scuttle serve` runs the server with the web app built in and prints its URL, `http://127.0.0.1:4310` by default. It keeps its database in `~/.scuttle` and stops on Ctrl-C. Pass `--port 0` for a free port, `--state-dir <dir>` for another state folder, or `--open` to open a browser. `--host` binds another address. Scuttle has no login, so anyone who reaches a non-loopback address can use it. To show the machine in Scuttle Connect, run `scuttle pair` once, then `scuttle agent start`. See [docs/connect.md](docs/connect.md).

`bun run cli:build` compiles the binary for this machine into `apps/cli/dist/scuttle`, and `bun run --cwd apps/cli build --all` builds every release target.

## Quick Start

Requires [Bun](https://bun.sh/) `>= 1.4` and [Rust](https://rustup.rs/) `1.94.1` (auto-selected via `rust-toolchain.toml`).

```bash
bun install
bun run desktop:prepare
bun run dev
```

Launch the native Electrobun desktop shell in live-reload dev mode.

```bash
bun run dev:desktop
```

Compile and install/update the standalone desktop app in-place (supports WSL -> native Windows WebView2 with Start Menu shortcut; re-run anytime to update):

```bash
bun run desktop:compile          # compile & install/update Scuttle Dev
bun run desktop:install          # compile, install/update, and launch
bun run desktop:compile -- --installer   # also build Windows Setup.exe
bun run desktop:verify           # compile without installing, then E2E-test the compiled bundle
bun run desktop:uninstall        # remove installed dev app & shortcuts
```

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

The server reads these environment variables once, at startup. Set one to `0` to turn its limit off.

| Variable                     | Default | Limits                                                                                                   |
| :--------------------------- | :------ | :------------------------------------------------------------------------------------------------------- |
| `SCUTTLE_MAX_ACTIVE_WORKERS` | `12`    | Delegated workers active at once, across all projects. Starting another fails until one settles.         |
| `SCUTTLE_MAX_TURN_MINUTES`   | `240`   | Minutes one turn can work before Scuttle stops it. Time spent waiting for you or a parent doesn't count. |

Scuttle puts no cap on worker spend, worker turns, or review rounds. How much a crew does is up to you.

Stopping a thread also cancels every worker under it. When a worker says PR work is done, Scuttle checks for a real diff, an open pull request and passing checks, waiting up to 10 minutes for running checks. If it can't confirm them, the worker ends as `needs_review` instead of `completed`. After a server restart, interrupted workers are `queued` and resume as worker slots free up. A worker that restarts interrupt more than 3 times is canceled.

## Releasing

Merging into `main` never releases. A release starts when a GitHub Release is published.

1. Open a version bump PR. This sets every workspace `package.json` and `bun.lock` to the next version:

   ```bash
   bun run release patch --dry-run   # show the plan
   bun run release patch             # or minor, major, preminor, prerelease, 1.2.3
   ```

2. Merge that PR after CI passes.
3. Cut the release from `main`:

   ```bash
   bun run release publish
   ```

   This starts the **Cut Release** workflow. It checks that every package has the version, drafts the GitHub Release with generated notes, builds the stable apps for Apple Silicon macOS and Windows x64, uploads the DMG, the Windows installer, both Electrobun update feeds (`stable-macos-arm64-*`, `stable-win-x64-*`), and the CLI binaries (macOS, Linux, `scuttle-windows-x64.exe`), then publishes the release. Installed apps pick it up from **Settings → Updates**.

You can also publish a release for a `v<version>` tag from the GitHub UI or with `gh release create`. The **Release macOS** and **Release Windows** workflows then build and upload the app assets to it. Uncheck **Set as the latest release** (or pass `--latest=false`); the workflows mark it latest once both update feeds are uploaded. Otherwise installed apps see a release with no update feed until the builds finish, or for good if one fails. Cut Release avoids this: the release stays a draft until every asset is uploaded.

To rebuild a release, run **Release macOS** or **Release Windows** by hand with its tag. A rebuild changes the build hash, so installed apps on that version are offered it again as an update.

A version with a prerelease suffix (`0.3.0-rc.1`) must be published as a prerelease, and the reverse; the workflows fail otherwise. Prereleases build **Scuttle Canary**, a separate app that installs beside Scuttle and does not update itself. They never become the latest release, so installed stable apps keep updating from the newest stable one.

First install on Windows 11: download `win-x64-Scuttle-Setup.zip`, extract all of it, then run `Scuttle-Setup.exe` from the extracted folder. The installer needs the files beside it, so running it from inside the zip fails. The build is not signed, so SmartScreen warns once; choose **More info → Run anyway**.

First install on macOS: open the DMG, drag Scuttle to Applications, then clear the download quarantine once (the build is not notarized):

```bash
xattr -cr /Applications/Scuttle.app
```

Later updates are downloaded by the app itself and need no extra step. To ship signed and notarized macOS builds instead, add the `ELECTROBUN_DEVELOPER_ID`, `ELECTROBUN_APPLEID`, `ELECTROBUN_APPLEIDPASS`, and `ELECTROBUN_TEAMID` repository secrets; the build turns signing on when they are present.

## Stack

| Layer                            | Technologies                                                              |
| :------------------------------- | :------------------------------------------------------------------------ |
| Web (`apps/web`)                 | React 19, React Compiler, Vite, TanStack Router, Tailwind CSS v4, Base UI |
| Desktop (`apps/desktop`)         | Electrobun v2 hosting the same SPA with an in-process backend             |
| Server (`apps/server`)           | Bun, Effect 4, SQLite (WAL), WebSocket and HTTP RPC                       |
| Native (`crates/scuttle-native`) | Rust workspace for performance-critical OS and native tasks               |

## Checks

```bash
bun run check
```

Pull requests into `main` must pass the **CI** workflow (`Checks` and `Rust`). `main` accepts changes only through pull requests, and force pushes and deletion are blocked.
