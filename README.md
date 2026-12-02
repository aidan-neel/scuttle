<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/hero-dark.svg" />
  <img src="docs/brand/hero-light.svg" alt="Scuttle" width="640" />
</picture>

**Fast, local-first workspace for coding agents across web and desktop.**

[Quick Start](#quick-start) · [Stack](#stack) · [Checks](#checks)

<br />

<img src="docs/screenshot.png" alt="Scuttle workspace" width="100%" />

</div>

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

## Releasing (macOS and Windows)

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

   This starts the **Cut Release** workflow. It checks that every package has the version, drafts the GitHub Release with generated notes, and calls the **Release** workflow. That builds the stable apps for Apple Silicon (`macos-26`) and Windows x64 (`windows-2025`) and uploads the installers and the Electrobun update feeds. Cut Release then publishes the release. Installed apps pick it up from **Settings → Updates**.

You can also publish a release for a `v<version>` tag from the GitHub UI or with `gh release create`. The **Release** workflow then builds and uploads the assets to it. Uncheck **Set as the latest release** (or pass `--latest=false`); the workflow marks it latest once both update feeds are uploaded. Otherwise installed apps see a release with no update feed until the build finishes, or for good if it fails. Cut Release avoids this: the release stays a draft until every asset is uploaded.

To rebuild a release, run **Release** by hand with its tag. A rebuild changes the build hash, so installed apps on that version are offered it again as an update.

A version with a prerelease suffix (`0.3.0-rc.1`) must be published as a prerelease, and the reverse; the workflows fail otherwise. Prereleases build **Scuttle Canary**, a separate app that installs beside Scuttle and does not update itself. They never become the latest release, so installed stable apps keep updating from the newest stable one.

A stable release has these assets. In a prerelease, every asset name starts with `canary-` instead, as in `canary-win-x64-Scuttle-Setup-canary.zip`.

| Platform    | Installer                   | Update feed                                                        |
| :---------- | :-------------------------- | :----------------------------------------------------------------- |
| macOS arm64 | `macos-arm64-Scuttle.dmg`   | `stable-macos-arm64-update.json`, `-checksum.json`, `.app.tar.zst` |
| Windows x64 | `win-x64-Scuttle-Setup.zip` | `stable-win-x64-update.json`, `-checksum.json`, `.tar.zst`         |

Every asset name includes its platform, so the two builds never overwrite each other. The Release workflow uploads nothing unless both builds pass, and fails if two assets share a name. A stable release never becomes latest with one platform's feed missing.

Windows arm64 is not built. Electrobun marks it beta, and the pinned Hutch cannot cross-build it. Windows 11 on Arm can run the x64 build under emulation; this is untested.

### First install on macOS

Open the DMG, drag Scuttle to Applications, then clear the download quarantine once (the build is not notarized):

```bash
xattr -cr /Applications/Scuttle.app
```

Later updates are downloaded by the app itself and need no extra step. To ship signed and notarized builds instead, add the `ELECTROBUN_DEVELOPER_ID`, `ELECTROBUN_APPLEID`, `ELECTROBUN_APPLEIDPASS`, and `ELECTROBUN_TEAMID` repository secrets; the build turns signing on when they are present. The Windows build never receives these secrets.

### First install on Windows 11

1. Download `win-x64-Scuttle-Setup.zip` and extract all of it. Keep the `.installer` folder next to `Scuttle-Setup.exe`; the setup reads the app from it.
2. Run `Scuttle-Setup.exe`. The build is not code signed, so SmartScreen shows **Windows protected your PC**. Select **More info**, then **Run anyway**.
3. Scuttle renders with the WebView2 runtime that ships with Windows 11, so nothing else needs installing.

Later updates come from `stable-win-x64-update.json` on the latest release and need no extra step. Windows code signing is not set up: Electrobun 2.0.7 has no Windows signing option, so there are no Windows signing secrets to add.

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
