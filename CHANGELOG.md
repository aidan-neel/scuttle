# Changelog

## [Unreleased]

## [0.15.0] - 2027-01-02

### Workspace

- Captains show a short activity summary in the sidebar. Open a Captain to see its workers, or edit its settings in one place and save once. (#567, #568)
- The home composer sits lower. Pull requests and Reviews now open separately. (#568)
- Choose whether an automation should triage issues, label and comment, or fix them and open a pull request. (#568)

### Settings and performance

- Usage shows the last 24 hours and displays indexed totals while the rest loads. Limits now includes Grok Build. (#568)
- Drive loads its file tree in one request and keeps recently opened folders ready. (#568)
- Model stack opens directly to roles and seats. Voice controls, dictionary corrections, and skill folders are easier to find. (#568)

### Fixes

- Restored automatic desktop sign-in and sized image previews to fit the image and window. (#566)
- Muse Code shows the model names reported by the CLI. (#568)

## Earlier changes through 0.14.0

### Security

- The Scuttle server now needs a sign-in, so other users and programs on your machine can't use it. The desktop app, `scuttle` commands, SSH hosts and linked machines sign in by themselves. In a browser, use `scuttle serve --open` or the new `scuttle open`, which gives you a link that works once. The browser stays signed in for 90 days.
- Other websites can no longer reach the server through your browser. To use a host name of your own, such as a reverse proxy, set `SCUTTLE_ALLOWED_HOSTS`.
- A script that calls the Scuttle API must send the token from `server-token` in Scuttle's data folder. The token changes each time the server starts.

### Home, Work and navigation

- The sidebar now has four places: **Home**, **Work**, **Agents** and **Reviews**. Issues, skills, schedules and the rest are in **Search** (Ctrl+K, ⌘K on macOS).
- **Home** opens with everything that needs you: approvals, questions, paused runs, failures, and pull requests and reviews that are ready. Press Ctrl+J to go there, J and K to move, and A, E, R, X or H to approve, reply, retry, reject or snooze. Agents asking for the same thing share one row, and one answer covers them all.
- The new **Work** board shows each task as queued, building, needs review, blocked or done, with its worktree and check results.
- The sidebar shows how much of each account's quota is used. Click it for the time each window resets. It stays hidden if no account reports limits.

### Agents

- A plan that touches 8 or more files, or starts 2 or more workers, now opens as a list you can edit before it starts.
- An agent now does a single focused task itself, on its own model. It starts workers for independent tasks, for reviews, or when you ask. Say "across 3 models", or any number, and it splits the work evenly between that many workers, each on a different model, with related work kept together.
- Each run now has limits: $25 of spend, 60 turns, 3 review rounds, and 4 workers at once. At a limit the run stops and asks whether to continue, and **Continue** gives it a fresh budget. A run is your last message to an agent plus everything it started from it.
- **Auto** permissions now follow rules: deny, then ask, then allow. Wiping your home folder or the repository, force-pushing a protected branch, merging, deleting cloud resources, and sending secrets over the network always need you. Commands Scuttle doesn't recognize now ask. Every automatic decision keeps its reason.
- A new install no longer starts with a Scuttle agent. Each project still gets its own project agent automatically, unless you remove it. **New agent** now asks for a type: a project agent works in one project, and an orchestrator works across all your projects and machines. If you already have the Scuttle agent, it stays as an orchestrator with its history, memories and schedules, and you can now remove it for good.
- Agents now message you only when they choose to. A lead's chat shows its messages, questions, images and workers, with a quiet **Working** line while it's busy; its tool calls and notes to itself stay out of the way. If a lead finishes your request without messaging you, you see its last note. Workers and plain threads still show all of their work.
- A lead keeps those private notes when its session resets, so long conversations carry on with its reasoning and not just what it told you.
- When a long session resets, the handoff now covers the whole session. Older turns, early decisions and the previous handoff carry over, where before it was written mostly from the newest turns.

- Stopping, steering or canceling an agent now ends everything it started, and so does Scuttle closing or crashing. Before, an old copy of the agent could keep editing the same folder beside the new one.

- A due schedule now waits while its agent is busy and runs when the turn ends. Before, that run was skipped.
- An agent can move its own thread to a linked machine. Tell it "I'm about to leave, move this to my workstation", and the thread moves when its turn ends and can carry on there by itself.
- An agent's machine is now its default, not its limit. Every agent knows your linked machines from the start and can run its workers on any of them.
- See what a working agent sees. When it or one of its workers has a page open in Scuttle's browser, its sidebar row shows a small live picture. Click it for a large view that keeps updating and zooms.
- Click **Working for 20s** in a chat to see the agent's thinking and steps while it works.
- **Hide from sidebar** in an agent's menu tucks it under **Hidden** at the end of the list without deleting it. It keeps working, and Home no longer picks it for you. Hiding applies to this device only.
- Removing an agent no longer holds you in a dialog. It runs in the background with a notice in the corner, and you can retry from there if it fails.
- Images in a chat open nearly full window. Click, scroll, pinch or press **+** and **-** to zoom, and drag to move around.
- A question card now stays open until you answer it, even after the agent's turn ends or Scuttle restarts. Your answers start the agent's next turn. Before, some providers gave up on the question after three minutes. A worker's question still holds up its turn.

### Reviews

- The new **Reviews** page reviews a pull request, a branch or your uncommitted changes. Read the findings beside the diff, mark them fixed or dismissed, ask follow-up questions, and post the result to the pull request. You can also start one with **Review** on a pull request.
- **Auto-Review** starts reviews for you. It's off by default. Once on, it answers `@scuttle` mentions on pull requests and posts its results there. Under **Settings → Reviews** you can also have it review new pull requests, new commits and finished turns.

- A review's diff now reads in chapters, such as contracts, core logic and tests, with lockfiles and generated code folded at the end. On each hunk, **Keep** marks it as read, and **Reject** or **Comment** sends the agent that wrote it a message.
- Flash and Deep reviews you start on local changes also run the project's own typecheck, lint and test commands, and the review shows the results. For a pull request, press **Run proof** first, because these commands run the change's own code. If the code changes afterwards, the results are marked out of date.

### Model stack

- **Settings → Model stack** is back, with three presets: **Best Quality**, **Stretch My Quotas**, and **Fast & Cheap**. Roles, seats and overrides are under **Advanced**.
- With a preset in use, a thread whose account runs out of quota, or gets close, moves to another account or model and carries on. The thread shows the switch.

### Worktrees

- Each worktree now has its own 20 ports. Copied `.env` files get their ports, local URLs, databases, Redis index and Compose name moved to match. A new database still needs creating in your setup script.
- Packages are copied from the main checkout when the lockfile matches, so a new worktree is ready sooner.

### Workers

- When a worker's provider session is lost and Scuttle starts a fresh one, the fresh session now includes the worker's original brief. Before, a resumed Claude worker got only the resume prompt and had to recover its task from thread history.
- When a model's quota runs out before a worker has started its work, the worker switches to another model in your model stack. A worker whose model you chose by name fails with a clear message instead. This covers Claude, Codex and OpenCode.
- Agents no longer start the same worker twice, or a second worker on an issue that already has one, unless they ask for it on purpose.
- Starting a worker from a branch that doesn't exist now fails and names the branch. Before, the worker started from another branch.
- When a worker can't start on a linked machine, the agent gets the reason, such as a project missing there, and not just an HTTP error.
- Agents can message a worker while it runs. The message waits for the current turn to end, so adding to a task no longer means canceling it.
- A lead can send you a message while it answers a worker's question. The worker gets only its answer.
- A worker that opened a pull request counts as finished once its checks end, for up to 30 minutes. A failed check or merge conflict is reported at once. If the worker's report leaves out the link, Scuttle finds the pull request by its branch.
- Pull request updates now say when checks are green but the base is behind, or when there are conflicts.
- Worker threads no longer show up in the sidebar's thread list. Open them from their agent.
- A worker whose Git command was cut off by a restart can commit again when it resumes. Before, a leftover `index.lock` in its worktree made every commit fail until you deleted it. Scuttle removes the file only when it's empty, older than the restart and no longer in use.

### Dev servers and previews

- Dev servers that agents start come back after Scuttle restarts, and restart after a crash. They stop when the last thread using them finishes.
- Preview tabs an agent opened close when its turn ends, unless it keeps them open. Tabs you opened or are looking at stay.

### Desktop

- A busy backend is no longer restarted after about 10 seconds of slow answers, which cut off every running agent. Scuttle still restarts one that stopped at once, and one that stays unresponsive after about two minutes. Agents now run at a lower priority than Scuttle itself.

- The Lens capture shortcut is now Ctrl+Shift+Space (⌘⇧Space on macOS) by default. If yours was still Ctrl+Space, it moves once; set it back under **Settings → Shortcuts** and it stays.

### Skills

- With skills turned off, the Skills page and **Settings → Skills** list only your own skills. Scuttle's come back as soon as you turn skills on.

### Secrets

- Save a secret from an agent prompt, choose a saved value on a later request, and rotate or delete credentials in **Settings → Secrets**. Saving is optional.

### Providers

- Muse Code now uses `muse serve` for model discovery, resumed conversations, tool approvals, and questions. Run `muse login` or set `META_API_KEY` to use Meta models. Muse 1.5.0 requires workspace trust to connect to MCP servers. If you trust every workspace you use with this provider instance, add `--trust-workspace` under **Settings → Providers → Muse Code → Launch arguments**. This also loads workspace skills and rules.
- Scuttle now supports only built-in providers and their additional accounts. Upgrading removes configurations for agents installed from the registry. Existing conversations stay on your machine. Select a supported provider to continue them.

- Turn on **Update provider CLIs automatically** in **Settings → Updates** and Scuttle keeps Claude Code, Codex, OpenCode, Devin and Mistral Vibe up to date while no turn is running. It's off by default. A CLI in a folder Scuttle can't write to now shows as managed elsewhere, where before it offered an update that failed.
- A turn that starts while its provider is updating now waits for the update to finish.
- A Claude conversation whose saved session is gone now carries on in a fresh session. Other failed turns now show the reason Claude gave, where it was only "Claude Code returned an error."
- Scuttle's Codex and OpenCode threads stay out of those apps' own thread lists. A Codex thread can still show there while its turn runs, and older threads are hidden after their next turn.

### Connect

- Move a thread or agent to another machine at any time, even with workers running. The workers keep running where they are and still report back, ask questions and wait for approvals from the new machine. During a turn, the move waits for the turn to end, and you can cancel it. Before you move, Scuttle says how many workers and uncommitted files stay behind. If a move fails, the agent keeps working where it was, with the reason and **Try again**. Both machines need this version of Scuttle.
- An agent's schedules and pull request watches move with it. Webhooks keep their address and pass through the old machine, so that machine has to stay online for them.
- Agents and threads you delete while signed out of Scuttle Connect stay deleted when you sign in again.

- Run agents on a Linux or macOS machine over SSH, with no Scuttle Connect account. Add it under **Settings → Environments → SSH hosts**, where Scuttle suggests the hosts in your `~/.ssh/config`. See [docs/ssh.md](docs/ssh.md).
- **Connect only when used** on an SSH host lets a machine that sleeps when idle stay asleep. Scuttle connects when you or an agent uses the host and disconnects after 10 minutes without use.

- Turn on **Keep this machine online** in Backend or Environments to keep bots and remote access available after quitting Desktop. The service starts again at sign-in.

- Desktop and web refresh shared preferences when you return to the app or reconnect.
- Stable and Dev keep separate machine pairings so the phone can reach both workspaces. Existing automatic pairings stay connected.
- Make a machine on a [hatch](https://github.com/Harville-Labs/hatch) server from **Settings → Environments → hatch machines**. Scuttle is installed on it, and it becomes an SSH host that connects only when used. See [docs/hatch.md](docs/hatch.md).

### Performance and hardware acceleration

- Switching between an agent and its workers reuses recent checkout data and transcript measurements.
- Scuttle groups related writes and checkpoints SQLite more often to keep its temporary journal smaller.
- The editor and syntax highlighting worker now share one copy of the highlighting engine.
- Linux desktop builds use GPU compositing when a render device is accessible. Software rendering skips expensive visual effects.

### Sidebar

- The sidebar now has a list of your projects, with your agents and threads below it. Click a project to see only its agents and threads, or **All projects** to see everything. Orchestrators stay in view because they work across projects.
- Agents take one line each. Point at one to see what it's doing.
- Threads are one list with the newest first. Each row shows its project's icon and how long ago it was active, or a mark when it's working, needs you, failed or finished.
- Click a section's name to fold it away. It stays folded the next time you open Scuttle.
- Your account is at the bottom left, with Automations, Skills and Settings together as icons on the right.
- Renamed Scuttleheads to Agents and matched the Threads heading color to Agents.

- When there are no open threads, the sidebar keeps just the Threads heading and its controls.

### iOS

- Scuttle uses Geist and Geist Mono, the desktop colors and Myna icons. Buttons ease into a press and spring back on release.
- New bot asks for a name, with optional avatar, machine, project and model choices.
- Connect retries a failed local workspace over the relay and keeps bots and threads from other machines visible. Environments distinguishes an offline machine from a missing relay.
- The app checks for account changes while open and retries unsent settings edits without overwriting unrelated desktop changes.
- The drawer hides empty Recents and shows a short bot preview with worker names instead of internal links.
- Idle workers are grouped under **Worker history** in the inbox. Search still finds their transcripts. Pinned workers and workers with unread updates, errors or requests stay visible.
- Worker rows show the task title and key. Tap the task title in the transcript to see the full instructions.
- Finished, failed and stopped workers now leave the chat, and the worker row goes away with its last active worker. Workers that wait for your approval or answer stay. Open a finished worker from **Workers** in the chat's menu or from its link in a message.
- Tap a worker link in a bot reply to open its transcript. Internal wake-up prompts no longer appear as messages from you.
- Swipe right from the left edge to search bots and threads in the drawer. Start a new thread from the drawer or the conversation header.
- The composer expands when you start typing. Floating controls use Liquid Glass on iOS 26. Switching machines keeps the draft open, and returning to a chat restores an unfinished reply while the app is running.
- The composer shows the selected model and effort. Filter models by provider or star favorites. New bots use the projects and models of the machine you choose.
- Buttons show a visible press even on a quick tap. Bot conversations show a single progress line while work is in flight.

### Model stack

- Choose models and effort by task role, add custom roles, and order Review and Council seats. Existing size assignments still work.
- Lead bots delegate every concrete task to workers by default, sending simple tasks to the `medium` tier and complex ones to `high`. No workflow command is needed.

### Bot conversations

- An agent's description and **Introduce** now fade out together on the first message, and the message glides into place instead of jumping.
- Leads now send one short message per turn: the outcome and what's next, without a running commentary. They still say what failed, what they didn't verify and what needs your decision. Agents created on older versions get this too. Default instructions stored in their profile update on their own, and anything you wrote or edited stays as it is.
- **Waiting for an answer** replaces the timer while a turn needs your input. You can still expand the trace.
- On web and desktop, answers stay where the bot asked the question. The avatar stays beside the last text bubble.
- Long messages keep their line breaks when a new reply starts, so the worker list stays in place.
- When a provider repeats a failure as its reply, the conversation shows the error once and keeps any distinct partial answer.
- Create Bot keeps Cancel and Create Bot in reach on short screens. Shape and color choices wrap on narrow screens.
- The Workers list gives task names more room on small screens. Costs below one cent show as `<$0.01`.
- A Crew panel that covers the conversation closes when you switch tabs. A panel beside the conversation stays open.
- When only workers are running, the Stop button says **Stop all workers**.
- Finished workers leave the chat. Open them from **Workers** in the chat's menu or from their link in a message.
- Questions stay on screen when you queue a message, and one that arrives while a chat is loading is no longer missed.
- Threads no longer stay on **Working** after their turn has ended.
- Chats scroll to the last message and stop there, without a blank area below it. Compaction shows one notice, not two.
- Closing the Crew panel while it's still opening no longer leaves it stuck on screen.
- The pull request list no longer jumps down as you go to click a row.

- Bot replies keep lists and quotes in the same bubble as their introduction. Only the latest reply shows the avatar. Select Activity to see completed steps and failures.
- Expand the file count under a turn to see paths and line counts for up to 100 files recorded in new checkpoints. Older checkpoints keep their totals.
- Active tabs and sidebar rows use a flat fill. The sync prompt blends into the sidebar. Questions appear in a compact card above the composer.

### Bot turns

- Ask a bot or thread to add a project from an existing folder, a local Git checkout, or a Git remote. Adding one needs approval when your mode requires it, creates a new folder only when asked, clones locally without syncing, and returns the project id for `scuttle_thread_launch`.
- Ask a bot to create a reusable agent in the same project. Describe its job, constraints and preferred model. The bot saves its instructions and links to its new thread.
- Bots and threads can page through all thread and chat history across projects with `scuttle_thread_list` (cursor, date range, role, agent, archive and text filters plus `turnCount`) and `scuttle_thread_read` (forward/backward position pagination, message and activity views, and text continuation). `scuttle_thread_search` adds date, source, role, agent, and per-thread match filters, and is allowed in Ask mode and read caching.
- During a turn, hover over Send to see whether it steers or queues your message. By default, Send steers the current turn and Alt+Enter (Option+Enter on Mac) queues a message. Choose **Queue** in Settings to reverse those actions.
- **No half-written links:** a streaming reply holds back a trailing link or image until its closing paren arrives, and a stopped reply drops it instead of showing `[SCUT`.
- **Stopped turns keep their report:** after a stop, the bot is told which workers that turn started, with links, so its next reply opens with the report the user missed.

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
