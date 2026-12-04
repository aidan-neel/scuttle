# Scuttle dogfood: Loop 3 report

**Result:** all five Loop 3 fix PRs (#58–#62) **PASS** on the real `Scuttle Dev.app`. Loop 3 itself found no regressions from #40, #19, #45 or #48.

## 1. Builds

| Use | SHA | What it is |
|---|---|---|
| Loop 3 testing | **`59344786164bb0eab1b5ebaa1c9aee9eead9fcbc`** (`5934478`) | `main` after #40, "refactor: shrink and clean up the codebase without behavior changes". `a0c4f09..5934478` is the single #40 commit |
| Loop 3 retest | **`5073b1596cc7d9dfb80d01dfcfec58d1ccdadf29`** (`5073b15`) | `main` after #58–#62 |

**How each build was made** (both times):
- On the Mac mini, in `~/scuttle`: `git fetch origin && git checkout main && git reset --hard origin/main`.
- `bun install --frozen-lockfile` (exit 0), then `bun run desktop:compile` (exit 0), which writes `~/Applications/Scuttle Dev.app`.
- Logs:
  - `5934478`: `loop-3/compile.log`
  - `5073b15`: `loop-4/compile.log`, `loop-4/bun-install.log`

**Run setup:**
- All bots and workers ran `claude-opus-5-5` at high effort.
- Sivir UI work stayed local:
  - Loop 3 used `dogfood/scuttle-test-loop3`, and the retest used `dogfood/scuttle-test-loop4`.
  - Both are at `8058336f` with no upstream.
  - `main` = `origin/main` = `8058336f`.
  - No remote heads or PRs were created.

**Launch note:** launching the app with `nohup` from SSH can't reach the login keychain, so every turn fails with "Not logged in". Launch through LaunchServices instead (`open [--env K=V] --stdout LOG "…/Scuttle Dev.app"`). This is an environment issue, not a Scuttle bug.

## 2. Loop 3 issues and where they stand

All were found on `5934478`. The details are in `findings.md` §5, and the timeline is in `runlog.md`.

| ID | Sev | Issue | Repro | Fixed by | Retest on `5073b15` |
|---|---|---|---|---|---|
| R-1 | P2 | Agents never learn that the user allowed or denied a tool call | Set the bot to Ask. Delegate `touch /tmp/x`. Click Allow or Deny inline | #59 | **Fixed** |
| R-2 | P2 | In Ask mode, the bot's own Scuttle tools are gated, and the card shows only the raw MCP name | Set the bot to Ask, then ask for a worker | #60 | **Fixed** |
| P2-13 | P2 | Performance cost undercounts interrupted turns. Restart-interrupted turns have no row | Steer, Stop all, or ⌘Q mid-turn, then compare `model_performance_runs` with `turns` | #61 | **Fixed** |
| L3-A | P2 | The bot believes stale limits after a restart and can't read the live ones | Launch with `SCUTTLE_CREW_MAX_COST_USD=1`, ⌘Q, relaunch with defaults, ask for the cap | #62 | **Fixed** |
| L3-B | P3 | `scuttle_task_status` shows `spentUsd: 0` right after a steer, and there's no `delivery` field | Steer a running worker, then call task status | #62 | **Fixed** |
| N-5 | P2 | No UI for bot memories | Open View Bot | #58 | **Fixed** |
| P2-5 | P2 | A canceled worker can't be resumed, and its inline ○ icon is the same as finished | Stop all, then ask the bot to resume one worker | — | Still open (Loop 4) |
| L3-D | P3 | Stop all doesn't wake or tell the bot | Stop all, then watch the bot | — | Still open (Loop 4) |
| L3-C | P3 | A stream cut inside a link label leaves a stray `[` | Stop while the bot streams a list of links | — | Not reproduced in 6 tries. Cuts inside the link target render cleanly |
| L3-E | P3 | Search snippets leak raw link targets and label bot-written text "You" | ⌘K, search "Rating" | — | Still open (Loop 4) |
| P2-9 | P3 | The model stack picker stays open after a pick, and there is no set-all | Settings → Model stack → pick a model | — | Still open |
| N-6 | P3 | Linux/Windows key labels on macOS | Settings → Shortcuts, composer `+` | — | Still open: "Upload attachment Ctrl+/" (`loop-4/l4-r2-23`), and Alt/Shift in Shortcuts |
| N-7 | P3 | The first tab is clipped when the strip overflows, and the strip is hidden on the new-thread view | Open 9 or more tabs | — | Still open |
| N-8 | P3 | Brief card band, steer bubble rendering | Open a worker thread | — | **The band is fixed**: the SIVI-13 "Steps, in order:" brief has no blank band (`loop-4/l4-r2-27`). The steer bubble still shows raw markdown (`loop-4/l4-r2-06`) |
| N-9, P2-11 | P3 | New-bot defaults; a paid onboarding turn when a bot is created | Bots `+` | — | Not re-checked |
| R-3 | P3 | `server.log` holds only startup lines | Read the log | — | Still open: 20 lines over 9 launches, all startup |
| R-6 | P3 | The window frame isn't restored | Resize, then ⌘Q and relaunch | — | Still open: always 1280×820 at (120,120) |
| R-4, R-5, R-7 | P3 | Raw link in the sidebar preview, working-note leak, settings search doesn't scroll | See `loop-2/REPORT.md` | — | Not re-checked. The sidebar preview showed `[Approval retest L4: …` once, a raw `[` (R-4) |

## 3. Loop 3 fix PRs

All five were merged on 2026-12-03 with **`Checks` = SUCCESS** and **`Rust` = SUCCESS** (CodeRabbit skipped), and all five were retested on build `5073b15`. Screenshot paths are relative to `~/scuttle-dogfood/`.

| PR | Branch | Merge SHA | Verdict |
|---|---|---|---|
| [#58](https://github.com/aidan-neel/scuttle/pull/58) feat(web): bot memories in View Bot | `feat/bot-memories-ui` | `b5ce03b8a8ac8cc36ab767e6b0372cd758cb69c9` | **PASS** |
| [#59](https://github.com/aidan-neel/scuttle/pull/59) fix(agents): tell the bot how the user answered permission prompts | `fix/approval-resolution-visibility` | `9c86a310868be88212b65820955f1a13edecfbe0` | **PASS** |
| [#60](https://github.com/aidan-neel/scuttle/pull/60) fix(agents): Ask bots coordinate; readable Scuttle tool cards | `fix/ask-mode-scuttle-tools-and-approval-cards` | `54e4b921c5cc841177f15341f3e6ab6dd50e3bb2` | **PASS** |
| [#61](https://github.com/aidan-neel/scuttle/pull/61) fix(server): finalized costs for interrupted turns | `fix/perf-interrupted-turn-cost` | `c1e30ed3dc45f2ccd2d04607dbb694136497d184` | **PASS** |
| [#62](https://github.com/aidan-neel/scuttle/pull/62) fix(bots): live crew limits each turn, steered spend | `fix/bot-live-limits-and-steer-spend` | `5073b1596cc7d9dfb80d01dfcfec58d1ccdadf29` | **PASS** |

### #58: bot memories UI (N-5): PASS

- **Open:** View Bot on Sivir Builder → Memories "11 memories". Pinned rows come first with a "Pinned" badge, then unpinned rows with an outline pin icon (`loop-3/retest-n5-memories-open.png`, `loop-4/l4-01-memories-scrolled.png`).
- **Search:** typed `L4` and pressed Return. The list filters to the one matching row, and the dialog stays open without saving (`loop-3/retest-n5-memories-search.png`).
- **Pin, unpin, delete:**
  - Pin → `agent_memories.pinned` = 1 at 22:42:20Z, and the badge appears at once (`loop-4/l4-02-memory-pinned.png`).
  - Unpin → `pinned` = 0 at 22:42:22Z.
  - Delete of the throwaway row `9a13a34d` → `select count(*) … where id='9a13a34d…'` = 0 (a hard delete).
  - The UI updated at once: the accessibility tree read 1 s after the click has no "Delete L4 disposable test memory" element left. Reopened, the section reads "10 memories" (`loop-3/retest-n5-memories-mutated.png`).
- **After two restarts:** the KUMQUAT search finds the Loop 4 canary row (`loop-4/l4-r3-07-memory-ui-after-restart.png`).
- **New P3 side issues** (Loop 4 L4-A, L4-B, L4-G):
  - Opening View Bot scrolls the bot transcript away from the end.
  - With Memories expanded at 1440×940, the dialog's Save and Remove bot footer is off-screen.
  - A hit count recorded after launch shows stale ("0 hits" while the DB has 1).

### #59: approval outcomes reach the bot (R-1): PASS

The bot was in Ask mode. The worker SIVI-46 ran two separate `touch` commands, and each prompted inline in the bot view.

**Allow** (`loop-3/retest-r1-allow-pending.png`, `loop-3/retest-r1-allow-resolved.png`):
- `approvals 83358e8a`: `status=resolved`, `selected_option_id=allow`, `resolved_at=2026-12-03T22:44:57.615Z`.
- `/tmp/scuttle-l4-allow` mtime is 16:44:57 local, the same second.

**Deny** (`loop-3/retest-r1-deny-pending.png`, `loop-3/retest-r1-deny-resolved.png`):
- `approvals 728629ce`: `resolved`, `deny`, `resolved_at=2026-12-03T22:45:09.856Z`.
- `/tmp/scuttle-l4-deny` does not exist, then or at the end of the run.

`retest-r1-allow-resolved.png` and `retest-r1-deny-pending.png` are the same capture, taken right after Allow. It shows the Allow card gone and the Deny prompt up.

**Raw input the bot received:** the wakeup note in the Builder's Claude JSONL at 22:45:15.101Z reads "The user answered this worker's permission prompts: allowed (Approve shell command: touch /tmp/scuttle-l4-allow) at 2026-12-03T22:44:57.615Z; denied (Approve shell command: touch /tmp/scuttle-l…".

**Bot report** (turn 75): "You allowed `touch /tmp/scuttle-l4-allow` and denied `touch /tmp/scuttle-l4-deny` … Scuttle's record: for this worker it logged your allow on the first prompt at 22:44:57 UTC and your deny on the second at 22:45:09 UTC … The worker's report: the first command ran and the second came back denied."

**Residual (copy only):** while waiting, the bot said prompts "will show up in that worker's thread", but they appear inline in the bot view. The tool docs (`mcpToolDefs.ts:334`) are correct, so this is the model's own paraphrase.

### #60: Ask-mode coordination and readable cards (R-2): PASS

- **Auto-allow:** with the bot in Ask, the delegation ran with no prompt for `mcp__scuttle__scuttle_delegate_task`. SQL `select count(*) from approvals where created_at > launch and title like '%elegate%'` = **0**. The worker still inherited Ask (`runtime_mode=approval-required`), and its Bash calls paused as designed.
- **Readable card:** I had the bot call the still-gated `scuttle_schedule_task`. The card read **"Approve Scuttle: Create Scheduled Task"** with the arguments `{"name":"L4 card probe","prompt":"reply OK","runAt":"2026-12-10T22:47:00Z"}` (`loop-3/retest-r2-scuttle-tool-card.png`).
  - Deny → `resolved/deny` at 22:46:37.006Z. The tool returned "Denied by user.", and `scheduled_tasks` has 0 rows.
  - The arguments render as raw JSON (P3 polish).
- **Not exercised:** the "Delegate worker: …" card variant. It appears only when `scuttle_delegate_task` itself is gated. In Plan mode the bot first asks "Approve ExitPlanMode", and that card shows no plan text. I denied it, so delegate was never called and 0 threads were created (`loop-4/l4-r2-26-delegate-card.png`). The variant is covered only by the PR's unit tests.
- In Ask, the bot's own Bash (`ls /tmp/…`) is still gated, which is correct (`loop-4/l4-06-bot-pending-after-deny.png`).

### #61: perf cost for interrupted turns (P2-13): PASS

SQL over every turn started after this build's first launch (22:36:49Z), with `turns LEFT JOIN model_performance_runs ON turn_id` grouped by turn:

| Interrupted by | Turn | `turns.cost_usd` | perf rows | perf `cost_usd` | cache write (perf = turn totals) |
|---|---|---|---|---|---|
| Steer | SIVI-47 #1 | 2.040831 | 1 | 2.040831 | 120630 = 120630 |
| Stop all | SIVI-48 #1 | 0.17659 | 1 | 0.17659 | 26190 = 26190 |
| Stop all | SIVI-49 #1 | 0.176665 | 1 | 0.176665 | 26202 = 26202 |
| Esc ×6 | Probe #22–27 | 0.097527 / 0.114963 / 0 / 0.092282 / 0.092195 / 0.092322 | 1 each | identical | 1410, 4079, 0, 102, 104, 104 (all equal) |
| ⌘Q, worker auto-resumed | SIVI-50 #1 | 0.723417 | 1 | 0.723417 | 59153 = 59153 |
| ⌘Q, bot turn | Builder #85 | 0.163622 | 1 | 0.163622 | 1321 = 1321 |

- **Totals:** 11 interrupted turns, $3.770414 in `turns` = $3.770414 in perf rows. 21 completed turns, $7.588186 = $7.588186. Turns that are completed or interrupted but have no perf row: **0**.
- The restart-recovered SIVI-50 turn now has its row, created 23:07:35.359Z, the same instant recovery marked it interrupted.
- All four token counts match `cost_detail_json.turnTotals` (input, output, cache read, cache write), and so does `cost_usd`. Every column is equal on all 11 interrupted turns, by SQL equality per column (turn 24 has no totals, so its zeros were compared as 0).
- **Not #61's fault (Loop 4 L4-E):** the turn usage itself undercounts output tokens on a mid-stream stop. Probe #22 records 1 output token for 1,668 streamed characters.

### #62: live limits and steered spend (L3-A, L3-B): PASS

**L3-A, live caps across a cap-env → default-env restart:**
1. Launch 2 (`open --env SCUTTLE_CREW_MAX_COST_USD=1 --env SCUTTLE_MAX_REVIEW_ROUNDS=1`; `ps eww` shows both).
   - The bot said "the crew cost cap is $1.00 per request and the review cap is 1 round … Scuttle includes a live limits block at the start of each turn … not inferring them from an old refusal" (`loop-4/l4-r3-03-lowcaps-belief.png`).
   - The cap was enforced: review round 2 was refused with "This request already ran 1 review round, the limit for one request (1) …" (`loop-4/l4-r3-04-review-cap-enforced.png`).
2. ⌘Q, then launch 3 with the default env (0 cap variables in `ps eww`).
   - The bot said "**the crew cost cap is $150.00 per request and the review cap is 3 rounds per request** … the live limits block at the top of this turn says so. Both caps are up from the $1.00 and 1 round of the last two turns" (`loop-3/retest-l3a-live-limits.png`).
3. Raw proof: the bot's Claude JSONL `<scuttle_limits>` block reads "Crew cost cap per request: $1.00 / Review rounds per request: 1" under launch 2 and "$150.00 / 3" under launch 3.

**L3-B, steer spend and delivery:**
- The bot steered SIVI-47, then called `scuttle_task_status` at once.
- It reported "`delivery` from the steer result: `"new_turn"`" and "`spentUsd` from the status result: `2.04`" (`loop-3/retest-l3b-steer-spend.png`).
- **Raw tool result** in the Builder JSONL at 22:49:46.574Z: `delivery` = `new_turn`, `spentUsd` = `2.04`.
- `turns`: SIVI-47 #1 was interrupted at $2.040831, and #2 started (origin=agent) at 22:49:46Z. The bot correctly explained that `spentUsd` is cumulative.

## 4. Screenshots on this machine

Everything is in `~/scuttle-dogfood/loop-3/` (synced from the mini):
- **Loop 3 run:** `r1-00` … `r1-11`, `r2-01` … `r2-19`, `r3-00` … `r3-10`, `r3-04-review-cap-refusal-turn17.txt`
- **Retest:**
  - `retest-00-launched`
  - `retest-n5-memories-open`, `retest-n5-memories-search`, `retest-n5-memories-mutated`
  - `retest-r1-allow-pending`, `retest-r1-allow-resolved`, `retest-r1-deny-pending`, `retest-r1-deny-resolved`
  - `retest-r2-scuttle-tool-card`
  - `retest-l3b-steer-spend`, `retest-l3a-live-limits`
- **Logs:** `findings.md`, `runlog.md`, `compile.log`, `bun-install.log`, `scuttle-app*.log`

The retest timeline and the supporting Loop 4 screenshots are in `~/scuttle-dogfood/loop-4/` (`runlog.md`, `l4-*`).
