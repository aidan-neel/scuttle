# Scuttle

Scuttle is a fast, easily installable local-first app running across **web** and **local desktop** (Tauri v2), powered by a **React + Vite + TanStack Router** frontend, a **TypeScript + Effect 4 (Bun)** backend, and **Rust** where native performance matters.

## Stack & Layout

- `apps/web` — React 19 + React Compiler + Vite + TanStack Router + Tailwind CSS v4 + Base UI. Pure client SPA that runs identically in a browser or inside the Tauri webview.
- `apps/desktop` — Tauri v2 desktop shell (`src-tauri/`, product `Scuttle`, identifier `dev.scuttle.app`). Starts `@scuttle/server` (`server/server.mjs`) with the bundled `scuttle-bun` sidecar, hosts `apps/web`, runs signed in-app updates (Stable and Beta tracks), and exposes a narrow `DesktopBridge`.
- `apps/server` — Bun + Effect 4 backend. Owns SQLite (`bun:sqlite` in WAL mode), domain services, WebSocket/HTTP RPC, and serving `apps/web/dist` in standalone CLI/web mode.
- `packages/contracts` — Shared `effect/Schema` wire contracts and the `DesktopBridge` contract.
- `packages/client-runtime` — Shared connection supervisor, RPC client, and client domain state.
- `packages/shared` — Small pure TypeScript utilities and branded IDs (subpath exports, no heavy deps).
- `crates/scuttle-native` — Rust workspace for performance-critical native capabilities.

## Architecture Rules

1. **One strict boundary.** Execution, persistence, filesystem, git, and process work belong in `apps/server` (or `crates/` called by it). Never reach around the server from `apps/web`.
2. **Same UI on web and desktop.** `apps/web` must run cleanly in a plain browser with `getDesktopBridge() === null`. Desktop-only capabilities live behind `DesktopBridge` in `packages/contracts` and degrade gracefully on web.
3. **Never bake localhost origins into `apps/web`.** Dev is single-origin: Vite proxies `/api` and `/ws` to `apps/server`. Hardcoding `http://localhost:...` in UI code breaks remote and packaged builds.
4. **Thin transport handlers.** HTTP routes, WebSocket RPC handlers, CLI entrypoints, and Tauri command handlers only decode input, call one Effect service method, and map errors. Domain logic lives in Effect services.
5. **Effect 4 service conventions.**
   - Import Effect modules from subpaths: `import * as Effect from "effect/Effect"`, never `import { Effect } from "effect"`.
   - Define services with `Context.Service`, errors with `Schema.TaggedError`, and service operations with `Effect.fn("Service.operation")`.
   - Keep runtime boundaries (`BunRuntime.runMain`, `ManagedRuntime`, `runPromise`) strictly at app entrypoints, never inside domain services.
6. **Type discipline.**
   - Model state with discriminated unions (`kind` / `_tag`) and branded IDs from `effect/Schema` — no optional-field bags.
   - No `any`, no unvalidated `as` casts. Parse external input at boundaries with `effect/Schema`.
   - Prefer inferred types over redundant annotations.
7. **React & UI discipline.**
   - Rely on React Compiler — avoid manual `useMemo` / `useCallback` unless profiling proves a specific need.
   - Use `useEffect` only to synchronize with external systems, never to derive render state.
   - Avoid continuously repainting CSS animations.
   - Keep UI primitives in `apps/web/src/components/ui` owning their variants; pass layout classes from parents.
8. **Rust discipline.**
   - Use Rust only where native performance or OS access justifies the boundary (PTY, file watching, search/indexing, system metrics).
   - Keep binaries thin and domain logic in library modules. No `unwrap()` / `expect()` on external input; no `unsafe` without a documented invariant.
9. **Code hygiene.**
   - Keep source files under **500 lines** (`bun run check:file-length` enforces this). Split by responsibility before a file grows past the limit.
   - Keep `*.test.ts(x)` files under each package or app's `tests/` directory, never alongside `.ts` files in `src/` (`bun run check:test-layout` enforces this).
   - Default to **no comments**. Add a short comment only to explain a non-obvious constraint, external quirk, or invariant the code cannot express.
   - Libraries over hand-rolled crypto, parsing, validation, or accessible widgets.
10. **Clean-room identity.** Scuttle takes architectural inspiration from open-source tools (such as MIT-licensed T3 Code), never their trademarks, branding, or copy-pasted boilerplate. Every module we port or rewrite must fit Scuttle's own boundaries and naming.

## Verification

Run before finishing any change:

```bash
bun run check          # parallel static checks (fmt, lint, file-length, test-layout, tauri-safety) + typecheck + test + rust:check
```

Run before any release, and after changing the desktop shell, the server bundle, or the web build:

```bash
bun run desktop:verify # compile the desktop app, check the bundle, run every E2E scenario against it
```

`desktop:verify` is the release verification command. It runs the `desktop:compile` Tauri build without installing, unpacks the result into a private folder (the `.app` on macOS, the extracted AppImage on Linux, a silent NSIS install on Windows), checks the bundle layout (app executable, `scuttle-bun` sidecar, `server/server.mjs` and `stdioBridge.mjs`, every referenced `web/` asset, `astack/skills`), boots the bundled `server/server.mjs` with the bundled `web/` on isolated state, and requires every `scripts/e2e` scenario to pass with no console errors or failed requests. Pass `--keep-bundle` to keep the unpacked bundle, `--bundle <dir>` to check an already unpacked one, and `--only <ids>` to rerun some scenarios. It drives the UI in headless Chromium and does not open the Tauri window, so check window chrome, the desktop bridge, and webview behavior by hand.

The release workflows also run `scripts/desktop-verify-windows.ts`, `scripts/desktop-smoke-windows.ts` (real Tauri WebView2 boot/health/quit smoke check on Windows CI), `desktop-verify-macos.ts`, and `desktop-verify-linux.ts` on the packaged installers (`*_x64-setup.exe`, `.dmg` and `Scuttle.app.tar.gz`, `.AppImage` and `.deb`) before anything reaches a release.

For fast iteration:

- `bun run dev` — starts `@scuttle/server` and `@scuttle/web` together (single-origin on `:5173`).
- `bun run dev:desktop` — runs `@scuttle/server` + `@scuttle/web` and launches `tauri dev` against the Vite dev server. Inside WSL, it mirrors the crate to `%LOCALAPPDATA%\Scuttle\desktop-dev` and runs the **native Windows** Tauri shell with the Windows `bun` and `cargo` (`SCUTTLE_DESKTOP_FORCE_LINUX=1` forces Linux/WSLg).
- `bun run desktop:compile` — stages the `scuttle-bun` sidecar, the bundled server, the web build, and `astack/skills` into `apps/desktop/src-tauri`, runs `tauri build`, copies the installers to `apps/desktop/artifacts`, and installs or updates **Scuttle Dev** in place (Windows: silent NSIS install into `%LOCALAPPDATA%\Scuttle Dev` with a Start Menu entry; macOS: `~/Applications`; Linux: AppImage plus launcher entry). Inside WSL, it builds the native Windows app in `%LOCALAPPDATA%\Scuttle\desktop-compile`. Pass `--launch` or run `bun run desktop:install` to launch it, `--env=stable` for the release app, `--no-install` (or `bun run build:desktop`) to build only, and `bun run desktop:uninstall` to remove it.
- `bun run test` — runs Bun unit tests across packages and apps.
- `bun run rust:check` — runs `cargo fmt --check`, `cargo clippy -- -D warnings`, and `cargo test`.
- One-off `bun -e` snippets that import dependencies such as `effect/Schema` must run from inside a package (for example `packages/shared`); the repo root does not resolve them.
