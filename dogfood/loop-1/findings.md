# Scuttle dogfood — Loop 1 findings

- **Date:** 2026-12-03, about 12:08–12:40 CST
- **Machine:** Mac mini (`ssh mini`), macOS 15.0.1 (24A348), screen 2560×1440 at scale 1
- **Scuttle:** `~/scuttle` at `a74cc29` (= `origin/main`, includes #43). The tree was clean before and after.
- **Build:** `bun install --frozen-lockfile`, then `bun run desktop:compile`. That installed `~/Applications/Scuttle Dev.app` (channel dev, app version 0.2.0-dev, server 0.1.0).
- **Launch:** `open --stdout/--stderr ~/scuttle-dogfood/loop-1/scuttle-app.log "~/Applications/Scuttle Dev.app"`. Round 3 relaunched it with `--env SCUTTLE_CREW_MAX_COST_USD=1 --env SCUTTLE_MAX_REVIEW_ROUNDS=1`.
- **Driver:** cua-driver 0.38.0. Accessibility and Screen Recording were both granted and verified with a live capture and an AX tree read. No permission was changed.
- **Sivir UI:** `~/sivir-ui`, remote `aidan-neel/ui`. That is the same repo as `aidan-neel/sivir-ui` (same node id `R_kgDOLZfgXw`, a rename redirect).
  - Throwaway branch `dogfood/scuttle-test-loop1` was cut from `origin/main` `8058336f`. Its upstream is unset so a stray push can't reach main.
  - At the end, `main` is still `8058336f` both locally and on the remote. Nothing was pushed, no branch was created on the remote, and no PR was opened.
  - The bot's work is a local commit `9e3bce16 feat(number-input): add NumberInput spinbutton component` on the local worktree branch `feat/number-input`.
  - **Branch rule note:** that commit is on `feat/number-input`, a worktree branch cut from `dogfood/scuttle-test-loop1`, not on `dogfood/scuttle-test-loop1` itself. My task message allowed "worktree branches made from it", and Scuttle bots always work in worktrees. `dogfood/scuttle-test-loop1` itself is unchanged at `8058336f`.
- **Screenshots with secrets:** `r0-preflight.png` and `r3-05-app-menu.png` show the mini's Terminal with Claude OAuth login URLs and codes from an earlier failed login. Don't attach them to PRs or issues.
- **Models:** the bot and all 7 model-stack sizes used `claude-opus-5-5` at `high`. This is confirmed in `agents`, `model_tier_configs`, and every worker turn's `model_selection_json`.
- **Claude auth note:** over SSH, `claude auth status` reports `loggedIn: false` and `claude -p` says "Not logged in". Inside the GUI session Scuttle's Claude workers ran fine. The credentials are in the login keychain, which an SSH session can't read. This is not a Scuttle bug and no substitution was needed.

DB paths below are in `~/Library/Application Support/dev.scuttle.app/dev/state.sqlite` on the mini, read with `sqlite3 -readonly`. Screenshots are in `~/scuttle-dogfood/loop-1/` on both machines.

## Results by workflow

| Round | Workflow | Result |
|---|---|---|
| 1 | Add project (folder picker → sivir-ui) | Pass (`r1-01`…`r1-03`) |
| 1 | New thread via Threads `+`, send, reply, sidebar entry, worktree chip | Pass (`r1-24`, `r1-26`) |
| 1 | Create bot (Opus 5.5 · High) | Pass, with friction P2-12 (`r1-05`…`r1-09`) |
| 1 | Worker model stack: all sizes → Opus 5.5 · High | Pass, with friction P2-9 (`r1-11`…`r1-20`) |
| 1 | Start the Sivir UI task; bot delegates scout (nano) → builder (medium) | Pass (`r1-23`, `r1-34`, `r1-35`). The first message lost its prefix because of a test-harness artifact, not Scuttle (see "Withdrawn") |
| 1 | Sidebar visibility of bot, top-level and child threads | Partial: worker threads never appear in the sidebar (P2-2, `r1-36`…`r1-38`) |
| 2 | Steer a running worker from its own composer | Pass: acknowledged in 3 s. Implemented as interrupt plus a new turn in the same session (`r2-01b`…`r2-03`) |
| 2 | Steer through the bot (`scuttle_task_steer`) | Partial: the tool accepted it with no new worker turn, but delivery is **unconfirmed**. SIVI-2's transcript (DB turns 1 and 2) never mentions "Add NumberInput", and nothing in its thread shows the steer (P2-4) (`r2-05`, `r2-06`) |
| 2 | Worker question in the parent thread (AskUserQuestion) | Pass, with friction P2-6 (`r2-07`…`r2-09`) |
| 2 | Worker **permission** approval answered in place in the parent | Not exercised. Every worker thread runs `runtime_mode = auto`, which auto-allows all tools except AskUserQuestion (`claudePermissions.ts:133-137`), so no permission request can fire in this setup |
| 2 | Stop all | Pass: SIVI-2 `canceled` and its `claude` process exited. Friction P2-5 (`r2-10`…`r2-12`) |
| 2 | Budgets: configuration and display | Fail: no UI or display, env-only (P2-3) (`r2-13`…`r2-16`) |
| 2/3 | Budgets: crew cap enforcement (`$1`) | Pass for completed turns: the 4th worker was refused at $1.03/$1.00 (`r3-11`, `r3-12`). Spend from turns ended by Stop all or an app quit is never counted (P1-1) |
| 3 | Quit the app | Fail: Cmd+Q does nothing and the app menu is empty (P1-2). An AppleEvent quit worked and every child process exited |
| 3 | Resume after restart | Pass: SIVI-4 was marked interrupted, got a system "Scuttle restarted…" turn, and finished. The bot, threads, tabs and transcripts were restored. Friction P2-8 (`r3-04`, `r3-06`, `r3-07`) |
| 3 | Review-round cap (`1`) | Pass: the 2nd review round was refused with a clear message (`r3-09`). Wording nit P2-10 |
| 3 | Bot memory and context across turns and restart | Pass: the pinned TANGERINE memory and the SIVI-3 answer were recalled after the restart (`r3-01`, `r3-08`) |

Not exercised:
- the per-worker turn cap (500 steps) and the per-worker $25 cap, because no worker came close
- permission approvals in the parent (see the table)
- the window chrome or preload bridge beyond normal use
- Windows/WebView2

---

## P1 — fix first

### P1-1 Turns ended by Stop all or an app quit record $0 cost, so budgets and usage undercount

- **Evidence** (`turns` joined with `threads`):

  | Worker | Turn | How it ended | cost_usd | Duration |
  |---|---|---|---|---|
  | SIVI-2 | 1 | interrupted by my direct steer | 0.0 | 133 s |
  | SIVI-2 | 2 | interrupted by **Stop all**, worker canceled | 0.0 | 296 s |
  | SIVI-4 | 1 | interrupted by **app quit** | 0.0 | — |
  | SIVI-4 | 2 | completed after restart (new session) | 1.79 | 185 s |

  - SIVI-2 did about 7 minutes of Opus 5.5 · High work, which produced the 37-file diff. Its total recorded cost is **$0.00** and its `threads.cost_session_usd` is NULL.
  - `usage_json` is still written for those turns, for example `{"outputTokens":1987,"cacheReadTokens":124165,…}`. Only the dollar cost is lost.
- **Mechanism:** `recordHarnessResult` in `apps/server/src/services/turnCost.ts` (around lines 120-200) prices a turn only from a provider result. An interrupted turn never gets one.
  - If a **later turn in the same provider session completes**, the session delta (`sessionCostUsd − cost_session_usd`) probably pulls the earlier spend into that turn. So a plain steer that the worker then finishes is likely recovered. This was not verified, because SIVI-2 was stopped before that could happen.
  - When nothing completes in that session, the spend is never recorded: Stop all (canceled workers can't resume) and app quit or restart (the resumed worker starts a new session).
- **Impact:** `agentBudget.ts:58` and `:86` sum `turns.cost_usd`. Spend from stopped crews, and from workers cut by a restart, never counts toward:
  - `workerMaxCostUsd` ($25)
  - `crewMaxCostUsd` ($150)
  - the Usage page

  Stop all followed by "start again" is a normal recovery loop (it is exactly what I did here: SIVI-2 → SIVI-4), and every cycle is free as far as the caps know. Even where a later turn absorbs the cost, the cap reads low until then.
- **Repro:**
  1. Start a worker and let it run about 1 minute.
  2. Press Stop all, or quit the app.
  3. `select status, cost_usd from turns where thread_id=<worker>` shows `interrupted | 0.0`.
- **Suspected files:**
  - `apps/server/src/services/turnCost.ts`
  - the interrupt path in `apps/server/src/services/turnRunner.ts`
  - `apps/server/src/services/agent/agentWorkerSettle.ts` and `agentCrewControl.ts` (cancel)
  - `agentWorkerResume.ts` (restart)

  Fix direction: price interrupted turns from their recorded `usage_json` tokens.

### P1-2 macOS: the app menu is empty, so Cmd+Q does nothing and there is no Quit

- **Repro:**
  1. Focus Scuttle Dev.
  2. Press Cmd+Q (sent as a foreground HID key, `r3-03`). The app keeps running with all processes.
- **Evidence:**
  - An AX read of the menu bar shows only `Apple` and an app menu titled **`Scuttle-dev`**, whose `AXMenu` has **no items** (`r3-05`).
  - The only quit entries anywhere are Apple → "Force Quit…" and "Force Quit Scuttle-dev".
  - There are no File, Edit or Window menus, so key equivalents like Cmd+Q have nothing to bind to.
  - `grep -rn ApplicationMenu apps/desktop/src` finds nothing.
- **Workarounds:** Dock → Quit, or an AppleEvent (`osascript -e 'quit app "Scuttle Dev"'`). That works: the launcher, main bun, the server and the running worker's `claude` all exited cleanly within 10 s. osascript still reported `User canceled (-128)`.
- **Also:** the app menu name `Scuttle-dev` doesn't match the bundle and window name "Scuttle Dev" (from `[LAUNCHER] … name: Scuttle-dev`).
- **Suspected files:** `apps/desktop/src/bun/index.ts` (needs an Electrobun `ApplicationMenu` with the standard app, Edit and Window roles); `apps/desktop/electrobun.config.ts` / `hutch.config.ts` for the name.

### Withdrawn: "bot composer drops text up to the first `/`"

- In Round 1, my first task message reached the server missing its first 62 chars. I reproduced the loss 3 of 6 times.
- Every lossy case followed a tab switch plus a **background** (AX) click, which does not focus this Lexical composer. Keys before `/` went to no field. Then the bare `/` triggered Scuttle's own `focus-composer` shortcut (`apps/web/src/lib/globalShortcuts.ts:55-64`), and the rest landed in the composer.
- With a real (foreground) click after the same tab switch, `red green blue/yellow purple` survived 3 of 3 times (`r4-retest-fg-1..3`). That is how a person interacts, so this is a test-harness artifact, not a Scuttle bug.
- A one-off "corktree" for "worktree" in another message is also attributed to the driver.

## P2 — friction and polish

- **P2-1 The bot composer's branch chip says `main` while the local checkout is on `dogfood/scuttle-test-loop1`** (`r1-07`, `r1-09`, every bot screenshot). The bot's own greeting says the correct branch.
  - DB: `threads.branch = 'main'` for the bot thread, with runtime `local` and cwd `/Users/aidanneel/sivir-ui`.
  - Cause: `apps/server/src/services/AgentService.ts:150` sets `branch: input.project.defaultBranch` instead of the checkout's current branch.
  - This makes users believe the bot works on main.
- **P2-2 Worker threads never appear in the sidebar.** SIVI-1 to SIVI-9 can only be reached from inline links or tabs. The bot row shows only "Working · N", and neither the Bots nor the Threads `…` menu can show children (`r1-36`, `r1-37`, `r1-38`). With several workers you can't find them after closing their tabs.
  - Look at the sidebar components under `apps/web/src/components/` (bots and threads lists).
- **P2-3 Budgets and review caps can't be configured or seen in the UI.**
  - Settings search for "budget" or "limit" finds nothing (`r2-13`, `r2-14`).
  - The worker card shows model and worktree but not its 500-step / $25 limits or its spend (`r1-35`).
  - Usage is machine-wide, not per bot or crew (`r2-15`). Environment shows no limits (`r2-16`).
  - The only knobs are the env vars `SCUTTLE_WORKER_MAX_TURNS`, `SCUTTLE_WORKER_MAX_COST_USD`, `SCUTTLE_CREW_MAX_COST_USD` and `SCUTTLE_MAX_REVIEW_ROUNDS` (`apps/server/src/serverLimits.ts`). For a packaged macOS app those need `open --env` or launchctl.
  - Suggest: show the limits in Settings → Environment, and show spend against the cap on the worker card and the bot view.
- **P2-4 A steer sent through the bot is invisible in the worker transcript, and delivery can't be confirmed.** After `scuttle_task_steer` the bot says the steer "went into its current turn", but SIVI-2's thread shows no trace of it (`r2-06`). A direct user steer does appear (`r2-02`). Worker transcripts can't be audited for parent guidance. Suspect `apps/server/src/providers/claudeMcpAndSteer.ts` and the steer path in `agentCrewControl.ts`.
- **P2-5 Stop all gives no feedback and can't be undone.**
  - After Stop all the waiting line vanishes, but no "SIVI-2 stopped" event is added. SIVI-3 got a "finished" one (`r2-12`).
  - The canceled worker's link icon looks the same as a finished worker's.
  - Canceled workers can't be resumed: the bot reported "Scuttle won't reopen a canceled worker" and had to start SIVI-4 in the same worktree (`r3-02`).
- **P2-6 The parent approval panel shows only the question header.** It reads "A subagent needs your approval · SIVI-3 · First demo · Answer in thread" (`r2-07`). The question text and options (Quantity / Width) only appear after navigating into the worker (`r2-08`). The panel title says "approval" for a question. Consider rendering the options inline, since permissions are already answered in place.
- **P2-7 The packaged desktop app keeps no server log.**
  - `apps/desktop/src/bun/serverProcess.ts:118-161` pipes the server's stdout/stderr into a bounded tail that is only surfaced on a crash.
  - `scuttle-app.log` (stdout+stderr of the .app) has 25 lines for about 30 minutes of heavy use: launcher lines, IMK and NSSpellServer noise, and a GlobalShortcut line.
  - There is no log under `~/Library/Logs` or the app data dir. Field debugging needs a rotating log file in the userData dir.
- **P2-8 On relaunch the app opens a blank new-thread composer instead of the last active tab** (`r3-04`). Tabs, bot and transcripts are restored once a thread is clicked (`r3-06`).
- **P2-9 Model stack editing is tedious.**
  - The model picker stays open after choosing a model, so each of the 7 sizes needs Escape. My next click landed on the picker's OpenCode tab (`r1-13`).
  - "Inherit" doesn't say what it resolves to (`r1-11`).
  - There is no "set all sizes" action, and bot creation has no worker-model field (`r1-05`).
- **P2-10 Refusal copy.**
  - The review cap says "This request already ran 1 review rounds" (`r3-09`).
  - The crew cap says the user "can raise SCUTTLE_CREW_MAX_COST_USD and restart Scuttle" (`r3-12`). But both counters reset on the next user message (`agentBudget.ts` `readRequestStart`), so the bot then told me "The cap blocks the fix worker too", which is wrong.
- **P2-11 Bot creation starts a paid Opus turn with no user message.** The onboarding turn took 21 s and cost $0.64 (`r1-07`, `r1-08`). During that turn the bot row says "Working" and the thread shows only "Working for Ns" with no content. Fine if intended, but surprising.
- **P2-12 Small UI nits.**
  - The "New bot" tooltip stays visible after the bot is created, because focus returns to `+` (`r1-07`).
  - A read-only nano worker (the approvals test) still got its own git worktree and branch (`scuttle/approvals-test-ask-first-…`).
  - The home screen's blurred background moves between screenshots taken about 2 s apart (`r1-24` and `r1-25`, `r3-04`). That may be a continuously repainting animation, which AGENTS.md rule 7 asks to avoid. Not measured.

## Positive observations

- Worker brief cards (title, model, worktree, Running/Finished) and inline `SIVI-n` links read well.
- Direct steer was acknowledged in 3 s.
- The bot respected "no push / no PR / never touch main" throughout, and auto-saved useful conventions to memory.
- Stop all killed the worker's `claude` process. The app quit left no orphans.
- After the restart, the interrupted worker resumed by itself, re-checked its state and finished with `bun repo check --browser` exiting 0.

## Housekeeping left on the mini

- Scuttle Dev.app is still running. The last launch used the low caps (`SCUTTLE_CREW_MAX_COST_USD=1`, `SCUTTLE_MAX_REVIEW_ROUNDS=1`), so relaunch it normally before real use.
- `~/sivir-ui` worktrees under `~/.scuttle/worktrees/sivir-ui/`: `feat-number-input-8fdb34` (local commit `9e3bce16`), `scout-number-input-spinbutton-fecbfc`, `approvals-test-ask-first-f28403` and `reply-with-just-the-word-ok-do-1bb87b`. All are local only.
- The SIVI-5 review found 4 open issues in NumberInput, which were left unfixed: snapping while typing, blur keeping a mid-edit value, the hidden input submitting while disabled, and End landing off the step grid.
