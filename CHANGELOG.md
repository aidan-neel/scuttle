# Changelog

## [Unreleased]

### Performance and hardware acceleration

- **Faster bot and worker navigation:** eliminated redundant route-mount fetches and cache revalidation thrash, stopped hidden/closed crew rails from forcing style recalculation, cached each thread's measured viewport-covering turn count so revisited conversations mount in a single render pass without a pre-paint `flushSync`, shared tab-strip overflow observation, and reused mount layout measurements in `useStickToBottom` (cutting 12-cycle renderer task time by ~30%, layout time by ~19%, script time by ~20%, and server CPU ticks during navigation by ~82%).
- **Lower disk and server overhead:** batched turn and delegation SQLite writes into single transactions with bounded WAL checkpoint tuning (cutting WAL size by ~62% and total SQLite footprint by ~34%), lazily decoded the speech catalog on demand, and cut redundant turn-path database and JSON churn.
- **Smaller web bundle:** deduplicated Shiki highlight worker chunks from the main bundle and lazy-loaded `FleetUpdatePanel` (cutting the built web bundle by ~1.16 MB / ~9.7%).
- **Capability-gated hardware acceleration with safe fallbacks:** added Linux `/dev/dri/renderD*` probing for WebKitGTK in Scuttle Desktop (enabling GPU compositing only when a usable render node is accessible, preserving native Metal/WebView2 acceleration on macOS and Windows, and respecting explicit software overrides) alongside WebGL capability probing (`data-render="hardware"|"software"`) that disables heavy backdrop blurs on software renderers while preserving reduced-motion behavior.

### Sidebar

- When there are no open threads, the sidebar keeps just the Threads heading and its controls.

### iOS

- Idle workers are grouped under **Worker history** in the inbox. Search still finds their transcripts. Pinned workers and workers with unread updates, errors or requests stay visible.
- Worker rows show the task title and key. Tap the task title in the transcript to see the full instructions.
- Tap a worker link in a bot reply to open its transcript. Internal wake-up prompts no longer appear as messages from you.
- Swipe right from the left edge to search bots and threads in the drawer. Start a new thread from the drawer or the conversation header.
- The composer expands when you start typing. Floating controls use Liquid Glass on iOS 26. Switching machines keeps the draft open, and returning to a chat restores an unfinished reply while the app is running.
- The composer shows the selected model and effort. Filter models by provider or star favorites. New bots use the projects and models of the machine you choose.
- Buttons show a visible press even on a quick tap. Bot conversations show a single progress line while work is in flight.

### Model stack

- Choose models and effort by task role, add custom roles, and order Review and Council seats. Existing size assignments still work.
- Bots work inline by default. An explicit workflow command enables delegation for the current task.

### Bot conversations

- Long messages keep their line breaks when a new reply starts, so the worker list stays in place.
- When a provider repeats a failure as its reply, the conversation shows the error once and keeps any distinct partial answer.
- Create Bot keeps Cancel and Create Bot in reach on short screens. Shape and color choices wrap on narrow screens.
- The Workers list gives task names more room on small screens. Costs below one cent show as `<$0.01`.
- A Crew panel that covers the conversation closes when you switch tabs. A panel beside the conversation stays open.
- When only workers are running, the Stop button says **Stop all workers**.

- Bot replies keep lists and quotes in the same bubble as their introduction. Only the latest reply shows the avatar. Select Activity to see completed steps and failures.
- Expand the file count under a turn to see paths and line counts for up to 100 files recorded in new checkpoints. Older checkpoints keep their totals.
- Active tabs and sidebar rows use a flat fill. The sync prompt blends into the sidebar. Questions appear in a compact card above the composer.

### Bot turns

- Ask a bot to create a reusable agent in the same project. Describe its job, constraints and preferred model. The bot saves its instructions and links to its new thread.
- During a turn, hover over Send to see whether it steers or queues your message. By default, Send steers the current turn and Alt+Enter (Option+Enter on Mac) queues a message. Choose **Queue** in Settings to reverse those actions.
- **No half-written links:** a streaming reply holds back a trailing link or image until its closing paren arrives, and a stopped reply drops it instead of showing `[SCUT`.
- **Stopped turns keep their report:** after a stop, the bot is told which workers that turn started, with links, so its next reply opens with the report the user missed.
- **Announce before dispatch:** bots write one short line naming what they're about to do and which worker role runs it, then start the worker, then finish with the links. Step-by-step narration stays off.

## [0.6.3] - 2026-12-09

### Freeze and deadlock fixes

- **Web render and scroll loops:** fixed an infinite `useSyncExternalStore` render loop in `EntityHoverCards` when linkified text mounted under two different project scopes simultaneously (such as a thread transcript alongside a `CrewDock` permission prompt); fixed an infinite 60fps `autoScroller` loop under Desktop's 105% zoom and fractional Windows DPI clamping; coalesced reduced-motion `MutationObserver` callbacks to one frame; replaced O(N²) DOM `.contains()` scans on Crew Rail toggle with O(N) ancestor walks; WeakMap-cached 60Hz streaming selectors (`AgentList`, `SubagentInlineLink`, `IssueInlineLink`); avoided redundant Markdown streaming scans and 80-step synchronous `localStorage` quota loops; removed the non-composited scroll-driven sidebar `mask-image` animation.
- **Instant sidebar collapse:** moved sidebar layout state below `SkulletProvider` (dropping `flushSync`) and replaced 23–24 per-frame layout width reflows with a single layout pass plus compositor-only canvas glide; stopped `useCoveredInert` from rebuilding `IntersectionObserver` + `querySelectorAll(FOCUSABLE)` on unchanged margins, batched `useTabListScroll` DOM reads before writes, and bucketed `/pulls` width updates.
- **Desktop shell WebView2 deadlocks and stalls:** moved `set_voice_hud_state` (fixing the `wry#583` Windows WebView2 window-creation deadlock), `open_external`, `set_zoom`, and `report_renderer_error` to async commands; moved browser opens off `on_navigation`/`on_new_window` callbacks; released the zoom lock before `set_zoom`, applied zoom only on `PageLoadEvent::Finished`, and ignored zoom key repeat; moved `FrameTracker` to one main-thread hop with serialized atomic file saves; hid the main window immediately on quit; moved `RotatingLog` disk writes to a dedicated writer thread with bounded queue; stopped blocking Local boot up to 10s on `wsl.exe -l -v`.
- **Server FTS5 and event-loop stalls:** migrated `turns_fts` and `agent_memories_fts` to direct row-id deletes (replacing unindexed full-table scans every 150ms during streaming and O(N²) boot backfill — 3,000-turn boot cut from ~844ms to ~1ms); skipped mid-stream FTS re-tokenization; replaced O(W × T) `WorktreeService` `realpathSync` loops and `ProjectService`/`CheckpointService` sync FS calls with async batched operations; batched `turnRecorder` usage writes into the 500ms broadcast window; added lightweight `ThreadService.get` for git/PR/schedule metadata lookups; bounded search `LIKE` fallback and lifted Bun's 10s HTTP idle timeout for git/worktree/thread/usage routes.

### Freeze-prevention gates and faster checks

- **Automated freeze gates:** added `bun run check:tauri-safety` (prevents sync WebView2/window/browser commands), `eventLoopBudget.test.ts` (seeded 2,000-turn server event-loop lag gate), E2E scenario 95 (`scenariosFreeze.ts` at 1.3125x fractional DPI + reduced motion + long-task and runaway-render watchdogs), and `scripts/desktop-smoke-windows.ts` in `release-windows.yml`.
- **Faster checks and CI:** rewrote `check:file-length` in Bun (`8.4s` to `0.06s`), parallelized `scripts/typecheck.ts` (including `scripts/`), enabled `bun test --parallel=4`, added parallel `scripts/check.ts`, sped up top 5 sleep-heavy tests by ~21s, and optimized CI `Rust` / Linux builds with `profile = "minimal"`, `CARGO_PROFILE_DEV_DEBUG=line-tables-only`, `--force-unsafe-io`, and parallel `rustup` + `apt-get`.

## [0.6.2] - 2026-12-09

### Performance and optimistic UI

- **Instant menus and dialogs:** replaced `React.lazy` Suspense stalls with `preloadableLazy` and shared stale-while-revalidate `Resource<V>` caches across model, environment, worktree, checkout, folder, and dev-server pickers (cold ModelPicker open cut from 347 ms to 41 ms).
- **Zero-lag composer and transcripts:** eliminated hidden mention/slash menu rebuilds on every keystroke, cached decoded drafts, skipped caret-only editor work, fixed React Compiler skips across composer/scroll/sidebar hooks, stabilized rewind callbacks so turns do not re-render on send/finish, rendered open streaming code fences as one text node, and replaced repainting shimmer/scroll masks with compositor-only equivalents (typing script work cut 48% idle and 35% while streaming).
- **Fast server replies and worktrees:** `GET /worktrees` returns immediately from cached status (1,747 ms to 21 ms on 123 worktrees) while keeping live dirty checks on removal; post-turn git checkpoints run asynchronously behind a per-checkout queue (reply-to-settled cut from ~185 ms to 2 ms) with seeded scratch indexes; usage broadcasts throttle to 500 ms.
- **Formally verified optimistic state:** added pure finite state machines (`Resource`, `Menu`, `FieldWrite`, `Removal`, `Create`, `Location`) verified by an exhaustive BFS model checker (86,379 reachable states, 291,872 transitions) with per-field optimistic overlays and safe rollback across thread, bot, queue, and project actions.

### Desktop, UX, and release fixes

- **Windows desktop polish:** suppressed the native Windows WebView2 browser context menu while keeping Scuttle's custom menus; added a first-run WSL vs Windows environment prompt when WSL is available; debounced window move/resize bounds sampling.
- **105% default desktop zoom:** starts desktop windows at 1.05x, reapplies on page load, and adds `Ctrl/Cmd + =, -, 0` zoom shortcuts around the 1.05x baseline.
- **Thread polish and conversational bots:** unified inline file chips to match 19 px inline code pills (was 23.44 px); tightened bot first greetings to 1–2 conversational sentences with no tool calls.
- **Release pipelines:** fixed `pr-labels.yml` startup failures, regenerated draft release notes on reused drafts in `cut-release.yml`, added PR cross-compile and smoke tests to `release-cli.yml`, and installed the Linux launcher icon with matching `StartupWMClass=scuttle`.

## [0.6.1] - 2026-12-09

### Changes

- The move dialog is now titled **Move** plus the thread or bot name. It shows the route from the current machine to the one you pick and lists only machines you can move to, with a Ready, Online, or Offline pill on each. The folder override stays collapsed behind **Change** (#314).

### Fixes

- WSL and Windows now find provider CLIs installed by nvm, fnm, Yarn, Linuxbrew, Scoop, Antigravity, and in `~/bin`. WSL reads your interactive login-shell `PATH` and prefers Linux CLIs over Windows ones (#313).
- The Windows installer shows the Scuttle icon (#313).
- The Windows CLI release asset is now `scuttle-cli-windows-x64.exe`, so it is not mistaken for the desktop app (#313).
- Fixed WSL `bun run desktop:install` Windows tool lookup (`%USERPROFILE%\.bun\bin` and `%USERPROFILE%\.cargo\bin` fallback) and updated installer URLs to `usescuttle.com` (#312).

## [0.6.0] - 2026-12-08

### Tauri v2 desktop app (#309)

- Replaced Electrobun with a lightweight Rust **Tauri v2** desktop shell (`scuttle` 12 MB stripped binary, ~200 ms cold backend startup, lower idle RAM, instant themed boot screen).
- **Single-file native installers** across all three platforms: Windows NSIS `Scuttle_0.6.0_x64-setup.exe` (silent per-user install via `irm https://usescuttle.com/install.ps1 | iex`, no `.zip` or `.installer` folder), macOS Apple Silicon `Scuttle_0.6.0_aarch64.dmg`, and Linux `Scuttle_0.6.0_amd64.AppImage` + `.deb`.
- **100% signed in-app updates with Release Track switcher:** switch between **Stable** and **Beta** tracks directly in **Settings → Updates** with signed Tauri manifests (`latest.json`) covering Windows NSIS, macOS `.app.tar.gz`, Linux AppImage, and Linux `.deb`, with no external download buttons on desktop.
- **Window bounds & HiDPI fixes (#307, #309):** rejects `0×0` and minimized `-32000` frames on Windows, centers defaults on the primary monitor, restores maximized state with logical HiDPI insets, and self-heals previously poisoned `640×480` frames.
- **Smaller web bundle:** stripped 49 redundant legacy `.woff` font files when `.woff2` twins exist, cutting **6.8 MB** from `apps/web/dist`.
- **Upgrade note from v0.5.x:** install `v0.6.0` once using the new native installer; existing Electrobun SQLite databases (`stable/state.sqlite`) are preserved in place automatically.

## [0.5.1] - 2026-12-08

### Skills (#257)

- Sync vendored astack skills with Bard-first design standards. The design order is now Bard, then Paper, then code.
- Add the `stageshow` skill, and rename `hillclimb` to `hill`, including in the composer slash menu.

## [0.5.0] - 2026-12-08

### Desktop performance (#302)

- 73% less JavaScript transferred on cold boot: immutable assets are gzipped, and cold dialogs load on first use, with Retry if a chunk fails to load.
- Syntax highlighting runs in a Web Worker, with a bounded cache, and only for code near the viewport.
- 62% less long-task time when switching threads, and no long tasks while resizing (headless Chromium benchmark).
- Autoscroll follows new output with a critically damped spring. It no longer yanks upward or crawls at a fixed speed.

### GitHub without `gh` (#296)

- Sign in with a personal access token, or with GitHub's device flow when `SCUTTLE_GITHUB_CLIENT_ID` is set. Pull request and issue workflows then use the GitHub API.
- **Add project → GitHub** searches your repositories and clones one in a single step.
- A sign-in saved in Scuttle now takes priority over the `gh` session.

### Projects, dev servers, and environments

- Scuttle Connect syncs Git projects across machines by normalized remote. Install one on another machine in one click, or add one by Git URL (#292).
- Managed dev servers keep running after a turn ends and are reused instead of started twice. Includes capped logs, SSH tunnels to linked environments, a thread header popover, and five bot tools (#297).
- The branch and worktree selector has a `Local | Worktree` switcher, filter-to-create, an inline new-worktree form, and uncommitted-change indicators (#298).
- Home, thread, and bot composers have an environment selector. Starting turns on a linked machine isn't supported yet (#299).
- The composer keeps focus across navigation, popup closes, clicks on empty space, and typing (#299).

### Live turns and replies

- Running turns show a live `Working for` timer with a shimmer, the latest work steps, and a subtle skeleton. Steps collapse when the turn ends (#294, #301).
- Repository paths in replies open in a read-only, syntax-highlighted file viewer (#301).
- Bot Leads dispatch real work to workers by default (#295). Plain threads reply more concisely (#301).
- Local images in model replies now load (#295).

### Platform and sign-in fixes

- macOS and Windows 11 top bars are aligned. On macOS, the traffic lights replace the sidebar logo (#291).
- Windows no longer shows the link URL bar on hover (#288).
- macOS finds Claude Code and other CLIs when launched from Finder or the Dock, and recognizes a Keychain sign-in (#289).
- The model selector shows the provider logo and model name without the provider text (#290).
- Antigravity's personal Google sign-in now works for PR watches, schedules, check-ins, and Antigravity delegation (#293).
