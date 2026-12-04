# Scuttle dogfood: Loop 2 report

- **Date:** 2026-12-03. Loop 2 ran 19:40–20:51 UTC on `5c5ca8e`. The retest of the Loop 2 fix PRs ran 21:05–21:33 UTC on `a0c4f09`.
- **Machine:** Mac mini (`ssh mini`), cua-driver 0.38.0, real `~/Applications/Scuttle Dev.app`. Every capture is a window capture with Scuttle covering the Terminal, so no screenshot shows Terminal content or secrets.
- **Scuttle build for the retest:**
  - `~/scuttle` was reset to `origin/main` `a0c4f09`. That is #57's merge, and it also contains #19, #45, #48 and #51–#56.
  - `bun install --frozen-lockfile` ran clean, and `bun run desktop:compile` exited 0 (`retest-compile.log`).
  - `origin/main` has since moved to `5934478` (#40) during the retest. Loop 3 runs on that build.
- **Sivir UI:** local `main` and `origin/main` are both `8058336f`. The local-only branch `dogfood/scuttle-test-loop3` was cut from `origin/main` with its upstream unset. Nothing was pushed and no PR was opened.
- **Models:** the bot and all 7 model-stack sizes ran `claude-opus-5-5` at `high`, per `model_tier_configs` and `threads.model/effort`.
- **Evidence:**
  - SQLite at `~/Library/Application Support/dev.scuttle.app/dev/state.sqlite`, read with `sqlite3 -readonly`.
  - The bot's Claude session JSONL `9acfbffe…`.
  - `git reflog` in `~/sivir-ui`.
  - Every PNG was viewed with the Read tool.

## 1. Summary

Loop 2 found 9 new issues (N-1…N-9) and re-checked the Loop 1 carry-overs. Six fix PRs (#52–#57) came out of it. All six merged with `Checks` and `Rust` passing, and **all six pass the real-app retest.**

| PR | Fix | Retest |
|---|---|---|
| #52 | rotating server log | **PASS**, but the log has little in it |
| #53 | caps visible and honest refusal copy | **PASS** |
| #54 | Ask mode with inline permission approval | **PASS** for Allow and Deny |
| #55 | restore the last tab on launch | **PASS** |
| #56 | wakeup queueing and early usage pricing | **PASS**. Re-rendering Loop 2's broken message was **not re-verified** |
| #57 | live branch context and `branch_mismatch` | **PASS** for both paths |

The retest also found 7 new issues, listed in §5 (R-1…R-7). The worst is that **the bot and worker never learn that the user approved or denied a tool call**, so after an Ask-mode run the bot tells the user Ask mode didn't work.

## 2. Proof: inline approvals in the bot view

### 2a. PR #51: inline worker *question* (Loop 2, on `5c5ca8e`). PASS

- `r1-inline-approval-pending.png` (a copy of `r1-03-worker-started.png`):
  - The bot view shows "A subagent has a question · SIVI-13 · asks a question" with a `1 / 2` stepper and real options (MANGO-ALPHA / KIWI-BRAVO).
  - It also has a custom-answer field and "Send answers".
  - There is no "Answer in thread" (live AX in `r1-approval-pending-ax-live.txt`).
- `r1-inline-approval-resolved.png`:
  - The answers were sent inline, and the panel cleared within 2 s.
  - `approvals` row `31111352…` is `resolved` with `answers_json={"Which fruit canary?":"MANGO-ALPHA","Which color canary?":"BLUE-DELTA"}` (`r1-approval-*-row.json`).
  - SIVI-13 reported `ANSWER: MANGO-ALPHA BLUE-DELTA`.

### 2b. PR #54: inline worker *permission* approval (retest, on `a0c4f09`). PASS

| Step | Evidence |
|---|---|
| Bot composer chip Auto → Ask | `retest-n4-ask-chip.png`. `threads.runtime_mode=approval-required`. It persists after switching to another bot and back (`retest-n4-ask-chip-persisted.png`) |
| Asked the bot for a nano worker that runs `touch /tmp/scuttle-dogfood-ask-test && ls -la …` | The bot's own `scuttle_delegate_task` call was gated first (approval `087219a8`, on the bot thread; see R-2). I allowed it (`retest-aux-05-bot-own-permission.png`) |
| Worker inherits Ask | SIVI-26 (`7056c4fe`) was created with `runtime_mode=approval-required` |
| **Inline `PermissionPrompt` in the bot view** | `retest-n4-ask-permission-pending.png`: "A subagent needs your approval · SIVI-26 · Ask-mode test… · needs approval", "Approve shell command", the description, the exact command in a code block, and **Allow / Deny** buttons. No SIVI-26 tab in the strip |
| DB row while pending | `deed548f…` `kind=permission`, `status=pending`, `thread_id` = SIVI-26, `command` = the touch command, created 21:17:26.410Z (`retest-n4-permission-pending-row.json`) |
| AX while pending | `AXButton "Allow"`, `AXButton "Deny"`, `AXStaticText "A subagent needs your approval"`. The query "Answer in thread" has **no match** (`retest-n4-permission-pending-ax.txt`). The file did not exist yet |
| **Clicked Allow inline**, a foreground click at 21:17:45Z | The row became `resolved` with `selected_option_id=allow` within 3 s. `/tmp/scuttle-dogfood-ask-test` mtime is **2026-12-03 15:17:45 CST**, the same second as the click. SIVI-26 turn 1 `completed`, $0.345747, and the report quotes the `ls -la` line (`retest-n4-ask-permission-resolved.png`, `retest-n4-permission-resolved-row.json`, `retest-aux-06-allow-clicked-3s.png`) |
| **Deny flow** (SIVI-27, `88066421`) | Approval `b7dfdc15` was shown inline (`retest-n4-ask-deny-pending.png`). I clicked Deny at 21:19:03Z. The row became `resolved` with `selected_option_id=deny`. The worker's tool call returned "`Denied by user.`", and its turn **completed 3 s later** ($0.348193) with no hang and no retry. The file was never created (`retest-n4-ask-deny-resolved.png`, `retest-n4-deny-row.json`, `retest-n4-ask-deny-bot-report.png`) |
| Back to Auto | `runtime_mode=auto` (`retest-aux-09-back-to-auto.png`) |

There were 6 permission approvals in the window: 5 allowed, 1 denied. None was left pending.

## 3. Loop 2 fix PRs: CI and real-app retest

All six PRs show `Checks` **pass** and `Rust` **pass** in `gh pr checks`. CodeRabbit skipped them.

| PR | Branch → merge SHA | Retest verdict | Evidence |
|---|---|---|---|
| [#52](https://github.com/aidan-neel/scuttle/pull/52) rotating server log | `fix/desktop-rotating-server-log` → `658792a0` | **PASS**, with R-3 | Before the first launch, `…/dev.scuttle.app/dev/logs/` did not exist. After it, `logs/` (0700) and `server.log` (0600) held `SCUTTLE_SERVER_READY {…port 4312}` and `INFO … Scuttle server listening at http://127.0.0.1:4312`. It **appended across both relaunches** and now has 6 lines from 3 starts (`retest-p52-server.log`, `retest-p52-logs-dir.txt`). Both stdout and stderr are piped to the writer, but after about 20 minutes of turns, workers and approvals it had **no request, turn or error lines**. Rotation at 5 MB was not exercised |
| [#53](https://github.com/aidan-neel/scuttle/pull/53) caps visible + refusal copy | `fix/caps-refusal-copy-and-visibility` → `eb8154c6` | **PASS** | Settings search "budget" and "limit" both find Environment (`retest-p2-3-search-budget.png`, `-limit.png`). Loop 2 found nothing for "budget". Environment → Limits lists all 6 caps with their env var names: 12 workers, 240 min, 500 steps, $25.00, $150.00, 3 rounds, plus "apply the next time Scuttle starts" (`retest-p2-3-settings-limits-all.png`). The worker brief card shows "**$0.36 of $25.00**" (`retest-p2-3-worker-spend.png`). Under low caps (`ps eww` shows `SCUTTLE_CREW_MAX_COST_USD=1 SCUTTLE_MAX_REVIEW_ROUNDS=1`), Limits shows **$1.00** and **1 round** (`retest-p2-3-settings-limits-lowcaps.png`). The refusals are quoted under the table (`retest-p2-10-refusal-copy.png`) |
| [#54](https://github.com/aidan-neel/scuttle/pull/54) Ask mode + delegation inheritance | `fix/ask-runtime-mode-and-delegation` → `319b6927` | **PASS** | §2b |
| [#55](https://github.com/aidan-neel/scuttle/pull/55) restore last tab | `fix/restore-last-active-tab-on-launch` → `15dd1bb1` | **PASS** | **Launch 1 after the upgrade** opened the blank composer (`retest-p2-8-launch1-after-upgrade.png`). That is expected: older builds stored a bare tab array with no `lastActiveKey`. **Relaunch 2**, after a real ⌘Q with SIVI-13 active, opened **SIVI-13** (`retest-p2-8-tab-restored.png`). **Relaunch 3**, after ⌘Q with the bot active, opened **Sivir Builder** (`retest-p2-8-tab-restored-2.png`). Threads `+` opened the new-thread composer and **stayed there after 1 s and 5 s** (`retest-p2-8-plus-1s.png`, `retest-p2-8-plus-new-thread.png`). ⌘⇧N did the same (`retest-p2-8-cmd-shift-n.png`). My first `+` click, right after the relaunch, left the view on SIVI-13. It was a misclick: it followed a downscaled AX capture, so the click was offset, and it hit the settle control of the "Reply with exactly LOOP2-THREAD-OK" row. That thread's `settled_at` is 2026-12-03T21:28:42.447Z, the moment of the click, and it moved to "Settled 1". It was not a bounce |
| [#56](https://github.com/aidan-neel/scuttle/pull/56) wakeup queue + early usage + safe links | `fix/wakeup-queue-early-usage-and-entity-links` → `211db6d9` | **PASS**. The old message's re-render was not re-verified | Notes and evidence follow the table |
| [#57](https://github.com/aidan-neel/scuttle/pull/57) live branch + `branch_mismatch` | `fix/bot-live-branch-context-and-warning` → `a0c4f09b` | **PASS** | Notes and evidence follow the table |

**#53 refusal copy, verbatim** (`retest-p2-10-refusal-copy.png`):
- Review cap: "This request already ran **1 review round**, the limit for one request (1)… **The count starts over when the user sends a new message**… SCUTTLE_MAX_REVIEW_ROUNDS sets the limit for every request from the next time Scuttle starts."
- Crew cap, after SIVI-29…32 ($0.39 + 3 × $0.21): "No new worker started: the workers for this request spent $1.03 of the $1.00 crew cap… **Their next message starts a fresh crew budget**…"

**#56 notes** (`retest-n3-evidence.txt`):
- **Queueing:** I typed a message ahead of time, and a script pressed Return 1.5 s after the bot's `origin=system` wakeup turn 57 started (21:22:43Z).
  - The composer showed "**1 queued message · runs after this turn**" with Steer now, edit and delete (`retest-n3-wakeup-queued.png`).
  - Wakeup turn 57 **completed** with its full SIVI-28 report (1,081 chars, $0.116773).
  - `queued_turns d389503a` became `promoted`. My message then ran as turn 58 and replied `QUEUED-OK` (`retest-n3-wakeup-queued-done.png`).
- **Early pricing:** I stopped turn 59 after 3.2 s. It is `interrupted` with `usage_json={"inputTokens":4,"outputTokens":8,"cacheReadTokens":154063,"cacheCreationTokens":109}` and **$0.077933**, where Loop 2 recorded $0 (`retest-aux-11-cost-probe-stopped.png`).
- **Unterminated links:**
  - Not re-verified in the UI. Loop 2's broken turn 30 (`…[SIVI-16](scuttle-thread://1882…`) is still in the DB, but I couldn't scroll to it in the long transcript, and search covers only user messages (`retest-aux-12`, `retest-aux-13`).
  - No broken `[◯SIVI-…](◯Thread` appeared in any retest screenshot.
  - The sidebar preview still shows raw link syntax (R-4).

**#57 notes:**
- Opening the bot moved `threads.branch` from loop2 to `dogfood/scuttle-test-loop3`. The chip reads "Local · dogfood/scuttle-test-loop3" (`retest-aux-01-bot-opened.png`).
- **The live branch wins over stale memories.** I asked for a worker without naming a branch.
  - The bot passed `branch:"dogfood/scuttle-test-loop3"`, and the SIVI-24 reflog says "Created from dogfood/scuttle-test-loop3".
  - The JSONL shows the injected `<scuttle_checkout> Current branch: dogfood/scuttle-test-loop3`.
  - The bot's memories still name loop1 and loop2, but neither won (`retest-n1-live-branch.png`).
- **Warning path:** I asked on purpose for `branch:"dogfood/scuttle-test-loop2"`.
  - The SIVI-25 reflog says "Created from dogfood/scuttle-test-loop2".
  - The tool result was `warnings:[{"code":"branch_mismatch","message":"The worker was cut from branch \"dogfood/scuttle-test-loop2\", but your current checkout branch is …"}]`. It does not block (`retest-n1-branch-mismatch-warning.png`, `retest-n1-evidence.txt`).

**State of #45 and #48** (this corrects the brief, from `gh pr view`):
- **#48** (sidebar bot worker threads) **merged** 2026-12-03 20:48:08Z as `8c333e4b`.
- **#45** (hide sidebar Threads until a thread is open) **merged** 20:48:34Z as `c89a8d4c`.
- Both are ancestors of `a0c4f09`, so the retest build already had them. The sidebar lists workers under the bot row ("32 workers", a running worker as "Running", "Show 22 more"), and Threads collapses into "Settled 1".
- The Loop 2 findings were written when #48 was held. That is no longer true.

## 4. Loop 2 issues and where they stand

| ID | Sev | Issue | Repro (one line; the full repro is in `findings.md`) | Status on `a0c4f09` |
|---|---|---|---|---|
| N-1 | P1 | The bot delegates from a stale remembered branch | Switch the checkout branch and ask an old bot for a worker without naming a branch. The worker is cut from the old branch | **Fixed** (#57) |
| N-2 | P2 | A turn interrupted before its first usage event is priced $0 | Send a message within 2 s of a bot wakeup (Steer mode). The cut turn has `usage_json` NULL and $0 | **Fixed** (#56) |
| N-3 | P2 | A user steer cuts the wakeup report and leaves a broken link | Same repro as N-2. The transcript shows `[◯SIVI-16](◯Thread` | **Fixed** in the transcript (#56). The sidebar preview still shows a raw `[label…` (R-4) |
| N-4 | P2 | No Ask mode, so permission approvals can't be reached | Look for an access-mode control in any composer. There is none, and every thread is `auto` | **Fixed** (#54). See R-1 and R-2 |
| N-5 | P2 | No UI for bot memories | Ask the bot to save a memory, then look for it in View Bot or Settings. It isn't shown anywhere | Open |
| N-6 | P3 | Linux/Windows key labels on macOS (`Ctrl+/`, `Alt+Enter`), and an "Allow" button beside a toggle that is already on | Open the composer `+` menu, then Settings → General | Open (`retest-aux-14-settings.png`) |
| N-7 | P3 | Tab strip hidden on the new-thread view, and overflow clipping | Press ⌘⇧N with tabs open, or open 9 or more tabs at 1280 px | Open (`retest-p2-8-cmd-shift-n.png`, `retest-p2-8-tab-restored-2.png`) |
| N-8 | P3 | Brief card blank band, raw markdown in the steer bubble | Open any worker thread, or one a bot has steered | Blank band still present (`retest-p2-3-worker-spend.png`) |
| N-9 | P3 | New-bot dialog: placeholder "Sivir Ui", no worker model field, paid onboarding turn | Bots `+` | Not re-checked |
| P2-3 | P2 | Caps not visible | Search Settings for "budget" | **Fixed** (#53) |
| P2-5 | P2 | Stop all: the canceled icon looks finished, and canceled workers can't be resumed | Stop all mid-run, then ask the bot to resume | Not re-checked here (Loop 3) |
| P2-7 | P2 | No desktop server log | Look under `~/Library/Logs` and userData | **Fixed** (#52). The content is thin (R-3) |
| P2-8 | P2 | Relaunch opens a blank composer | ⌘Q with a thread open, then relaunch | **Fixed** (#55) |
| P2-9 | P2 | Model stack picker stays open after a pick, and there is no "set all sizes" | Settings → Model stack → pick a model | Not re-checked here (Loop 3) |
| P2-10 | P2 | Wrong refusal copy | Hit the review and crew caps under low caps | **Fixed** (#53) |
| P2-11 | P3 | Paid onboarding turn | Create a bot | Not re-checked |
| P2-13 | P2 | Performance-run cost leaves out cache writes on cut-short runs | Steer or Stop a running worker, then compare Performance with `turns.cost_usd` | Not re-checked here (Loop 3) |

## 5. New issues found during the retest

These are carried into Loop 3 triage.

**R-1 (P2): the bot and worker never learn that the user approved or denied a tool call.**
- **Repro:** set the bot to Ask, delegate a mutating Bash task, and Allow it inline.
- **Result:**
  - The worker reports "The command ran once with no permission prompt".
  - The bot tells the user "no permission prompt appeared… either ask mode wasn't on for this worker or it allows writes to /tmp" (`retest-n4-ask-permission-resolved.png`).
  - After a Deny it says "If you didn't press deny in SIVI-27's thread yourself, something else denied it" (`retest-aux-08-deny-bot-final.png`).
  - The bot also tells users that prompts appear "in that worker's thread", but they appear inline.
- **Impact:** the agents tell the user, wrongly, that the safety feature didn't work.
- **Fix direction:** record who resolved each approval, when, and from where (for example in the worker's final report context, in the `scuttle_task_status` output, and as a wakeup note). Update the bot prompt about inline approvals.

**R-2 (P2): Ask on a bot gates the bot's own coordination tools, and the prompt shows only the raw tool name.**
- The bot's `scuttle_delegate_task`, `scuttle_task_status` and a read-only `ls -la` each needed approval: 3 of the 6 prompts in 3 minutes.
- The card reads "Approve mcp__scuttle__scuttle_delegate_task" with no role, title, branch or brief (`retest-aux-05-bot-own-permission.png`, `retest-aux-07-deny-bot-own-permission.png`, `retest-aux-05-bot-own-approval-row.json`: `description:null, command:null`).
- **Fix direction:** auto-allow Scuttle's own read-only coordination tools, and show a readable title plus key arguments for delegate calls.

**R-3 (P3): `server.log` has only startup lines.**
- After about 20 minutes and 9 worker runs, it had no request, turn, worker or approval lines. That limits what the #52 log can diagnose.
- **Fix direction:** log turn start and end, delegation, approval and error events at info level, without prompts or content.

**R-4 (P3): the sidebar preview of a working bot shows raw markdown link syntax.**
- Examples: "[Ask-mode test: touch /tmp file …" (`retest-aux-06-allow-clicked-3s.png`), "[Deny test…", "[Queue test…".
- This is the sidebar half of N-3.

**R-5 (P3): the bot's working notes leak into the transcript.** "Need the full summary for denial text." shows as assistant text (`retest-aux-08-deny-bot-final.png`).

**R-6 (P3): the window frame isn't restored on relaunch.** The app always reopens at 1280×820 at (120,120).

**R-7 (P3): settings search lands on the top of Environment.** It doesn't scroll to or highlight the Limits group that matched (`retest-p2-3-settings-limits.png`).

## 6. Files (both machines, `~/scuttle-dogfood/loop-2/`)

**Loop 2 (on `5c5ca8e`):**
- `r0-*`, `r1-*`, `r2-*`, `r3-*`, `r4-*` and `final-state.png`. Indexed in `findings.md` §5.
- Key proof: `r1-inline-approval-pending.png`, `r1-inline-approval-resolved.png`.

**Retest (on `a0c4f09`):**

| Group | Files |
|---|---|
| #57 | `retest-n1-live-branch.png`, `retest-n1-branch-mismatch-warning.png`, `retest-n1-evidence.txt` |
| #54 | `retest-n4-ask-chip.png`, `retest-n4-ask-chip-persisted.png`, **`retest-n4-ask-permission-pending.png`**, **`retest-n4-ask-permission-resolved.png`**, `retest-n4-ask-deny-pending.png`, `retest-n4-ask-deny-resolved.png`, `retest-n4-ask-deny-bot-report.png`, `retest-n4-permission-pending-row.json`, `retest-n4-permission-pending-ax.txt`, `retest-n4-permission-resolved-row.json`, `retest-n4-deny-row.json` |
| #56 | `retest-n3-wakeup-queued.png`, `retest-n3-wakeup-queued-done.png`, `retest-n3-evidence.txt` |
| #53 | `retest-p2-3-search-budget.png`, `retest-p2-3-search-limit.png`, `retest-p2-3-settings-limits.png`, `retest-p2-3-settings-limits-all.png`, `retest-p2-3-settings-limits-lowcaps.png`, `retest-p2-3-worker-spend.png`, `retest-p2-10-refusal-copy.png`, `retest-p2-10-refusal-copy-review.png` |
| #55 | `retest-p2-8-launch1-after-upgrade.png`, `retest-p2-8-tab-restored.png`, `retest-p2-8-tab-restored-2.png`, `retest-p2-8-plus-1s.png`, `retest-p2-8-plus-new-thread.png`, `retest-p2-8-cmd-shift-n.png` |
| #52 | `retest-p52-server.log`, `retest-p52-logs-dir.txt` |
| Supporting | `retest-aux-00`…`retest-aux-18` screenshots, `retest-aux-05-bot-own-approval-row.json`, `retest-runlog.md` (timestamped log), `retest-compile.log`, `retest-bun-install.log`, `retest-scuttle-app{,-2-lowcaps,-3}.log` |

**State left behind:**
- The `a0c4f09` app was quit with ⌘Q at 21:33Z. It was rebuilt from `5934478` for Loop 3 (see `loop-3/findings.md`).
- The thread "Reply with exactly LOOP2-THREAD-OK" was settled by my misclick.
- Worker worktrees for SIVI-24…32 are local only.
- `/tmp/scuttle-dogfood-ask-test` exists (the Allow proof). The Deny file was never created.
