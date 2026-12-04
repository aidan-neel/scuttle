# Scuttle dogfood: Loop 4 report

**Result:** 5 of the 6 Loop 4 fix PRs **PASS** on the real `Scuttle Dev.app`: #63, #64, #65, #67 and #68.

**#66 is a partial FAIL.** Its steer markdown, search snippets and tool cards work. But ⌘K still labels the bot's delegation briefs "You", and it labels the bot's steers "Agent" instead of the bot's name.

The retest found no regressions from #63–#68. Loop 5 did find a pricing bug next to #65, L5-F: the first completed turn after a provider-process restart is priced $0. It predates #65. See `../loop-5/findings.md`.

## 1. Builds

| Use | SHA | What it is |
|---|---|---|
| Loop 4 testing | **`5073b1596cc7d9dfb80d01dfcfec58d1ccdadf29`** (`5073b15`) | `main` after #58–#62 |
| Loop 4 retest (and Loop 5) | **`9cdcf1cc40f40e63696c2e6f3a7705af29b46e1d`** (`9cdcf1c`) | `main` after #63–#68 |

**How each build was made:**
- On the Mac mini, in `~/scuttle`: `git fetch origin && git checkout main && git reset --hard origin/main`.
- `bun install --frozen-lockfile` (exit 0), then `bun run desktop:compile` (exit 0). This writes `~/Applications/Scuttle Dev.app`.
- Logs:
  - `5073b15`: `loop-4/compile.log`, `loop-4/bun-install.log`
  - `9cdcf1c`: `loop-5/compile.log`, `loop-5/bun-install.log`
- **Bundle check for `9cdcf1c`:** `server.mjs` contains "stopped these workers with Stop all" and `scuttle_previous_turn_interrupted`. The web bundle contains "Set all sizes".

**Run setup:**
- Every launch went through LaunchServices (`open [--env K=V] --stdout LOG "…/Scuttle Dev.app"`) so Claude workers can reach the keychain.
- Bots and workers ran `claude-opus-5-5` at high effort:
  - All 7 threads created in Loop 4 and all 9 created in the retest and Loop 5.
  - During the retest, a global "Set all sizes" override pinned every size to Opus 5.5 High. I cleared it at the end.
- **Sivir UI** stayed local:
  - Loop 4 used `dogfood/scuttle-test-loop4`, and the retest used `dogfood/scuttle-test-loop5`. Both are at `8058336f` with no upstream.
  - `main` = `origin/main` = `8058336f`.
  - No remote heads or PRs were created. The latest sivir-ui PR is still #217.
- **macOS:** no permission prompts appeared, so there is no `BLOCKED.md`.

## 2. Loop 4 issues and where they stand

All of these were found on `5073b15`. Details are in `findings.md`, and the timeline is in `runlog.md`.

| ID | Sev | Issue | Repro | Fixed by | Retest on `9cdcf1c` |
|---|---|---|---|---|---|
| P2-5 / L3-D / L4-D | P2 | Stop all records "you stopped my thread", doesn't wake the bot, can't resume a canceled worker, and uses the same ○ icon as finished | Stop all on a bot with running workers, then ask it to resume one | #64 | **Fixed** |
| L4-F | P3 | After a restart cuts off a bot turn, the bot thinks it answered "No response requested." | Stream a long answer, ⌘Q, relaunch, ask "did you answer?" | #63 | **Fixed** (⌘Q and Esc) |
| L4-E | P3 | Turns stopped mid-stream record only 1–8 output tokens | Esc or ⌘Q 20–30 s into a long reply | #65 | **Fixed**. A separate P2 sits next to it: L5-F |
| L4-B | P3 | With Memories expanded, View Bot is taller than a 940 px window and its footer is off-screen | View Bot → expand 11 memories at 1440×940 | #68 | **Fixed** |
| L4-G | P3 | View Bot shows a stale memory hit count | Recall a memory, then open View Bot | #68 | **Fixed** |
| L4-A | P3 | Opening View Bot scrolls the bot transcript away from the end | Scroll to the end, open and close View Bot | — (not in #68) | **Still open** (`loop-5/l5-r1-06…07`) |
| L4-C | P3 | macOS autocorrect turns "Sivir" into "Savior" in the composer | Type "Sivir " | #67 | **Fixed**. Double-space still becomes ". " (L5-A) |
| N-6 | P3 | Ctrl, Alt and Shift labels on macOS | Settings → Shortcuts, composer `+`, search tooltip | #67 | **Fixed** |
| P2-9 | P3 | The model stack picker stays open after a pick, and there is no set-all | Settings → Model stack → pick a model | #67 | **Fixed** |
| N-8 (steer bubble) | P3 | The steer bubble shows raw `**` and backticks | Steer a worker with markdown | #66 | **Fixed** |
| L3-E | P3 | ⌘K labels bot-written text "You" and leaks raw markdown and link targets | ⌘K "PinInput", "Rating" | #66 | **Partly fixed.** Snippets are clean and highlights match whole words. System notes now say "Scuttle". Delegation briefs still say "You", and steers say "Agent" |
| L4-H | P3 | Gated Scuttle tool cards show raw JSON; the ExitPlanMode card shows no plan | Ask mode + `scuttle_schedule_task`; Plan mode + delegate | #66 | **Fixed.** The plan shows as raw markdown under the title "ExitPlanMode" (L5-C) |
| N-7 | P3 | The first tab is clipped when the strip overflows; the new-thread view has no tab strip | Open 9+ tabs; Threads `+` | — | Still open |
| R-6 | P3 | The window frame isn't restored | Resize to 1440×940, ⌘Q, relaunch | — | Still open: 1280×820 at (120,120) on all 3 relaunches |
| R-3 | P3 | `server.log` holds only startup lines | Read the log | — | Still open: 24 lines over 11 launches |
| R-4 | P3 | Raw `[` in the sidebar preview | Bot reply that starts with a link | — | **Fixed**: "SIVI-53 is resumed and done." (`loop-5/l5-r2-18`) |
| N-9 | P3 | New-bot dialog defaults | Bots `+` | — | Defaults are fine. The name placeholder reads "Sivir Ui" |
| R-7 | P3 | Settings search doesn't scroll to the match | Search settings for "limit" | — | Still open |

## 3. Loop 4 fix PRs

All six were merged on 2026-12-03 with **`Checks` = SUCCESS** and **`Rust` = SUCCESS** (CodeRabbit skipped). I checked this with `gh pr view`. All six were retested on build `9cdcf1c`. Screenshot paths are relative to `~/scuttle-dogfood/`.

| PR | Branch | Merge SHA | Verdict |
|---|---|---|---|
| [#63](https://github.com/aidan-neel/scuttle/pull/63) fix(agents): explain a cut-off previous turn on the next resumed turn | `fix/interrupted-previous-turn-context` | `6fe3e99a53f2b53de6d5fa83870b9f13b38d4475` | **PASS** |
| [#64](https://github.com/aidan-neel/scuttle/pull/64) fix(agents): give Stop all its own reason, tell the bot, and let canceled workers resume | `feat/stop-all-wakeup-and-resume-canceled` | `0bb0420a097f2e9d86556d352c96ad93c7f50094` | **PASS** |
| [#65](https://github.com/aidan-neel/scuttle/pull/65) fix(server): count streamed output on interrupted turns | `fix/interrupted-stream-output-tokens` | `14bdca991718cd523bdd861acfd2e50700748c2e` | **PASS** |
| [#66](https://github.com/aidan-neel/scuttle/pull/66) fix(thread): polish steer messages, search, and approvals | `fix/steer-markdown-search-snippets-and-approval-args` | `9cdcf1cc40f40e63696c2e6f3a7705af29b46e1d` | **Partial FAIL** (search author labels) |
| [#67](https://github.com/aidan-neel/scuttle/pull/67) fix(web): show macOS shortcut symbols, stop composer autocorrect, and close model stack picks | `fix/macos-shortcuts-autocorrect-and-model-stack` | `a71e34f8e183bb7dcb4f60090bcf4438aa69638b` | **PASS** |
| [#68](https://github.com/aidan-neel/scuttle/pull/68) fix(web): fit View Bot in the window and refresh memory hits on open | `fix/view-bot-scroll-and-fresh-memories` | `2b440549901ff1a882bc08bf934d78547a4daf9d` | **PASS** |

### #64: Stop all reason, bot wakeup, resume, icon: PASS

- **Setup:** On Loop2 Probe, I delegated PACE5-A (SIVI-53, `c863b3ed`) and PACE5-B (SIVI-54, `277f6158`), both Opus 5.5 high. Before: 60 threads and 54 delegations.
- **Reason:** I clicked Stop all at 23:54:38Z. Both rows now read `status = canceled` and `result_summary = "Canceled: The user stopped these workers with Stop all."`.
- **Wakeup:** I sent nothing after Stop all.
  - `parent_notified_at` was set to 23:54:41.017Z.
  - Probe turn 29 (`origin = system`) started at 23:54:38.346Z with "Scuttle note: the user pressed Stop all, which canceled SIVI-54 ("PACE5-B"), SIVI-53 ("PACE5-A"). The user did not stop you. … resume it with scuttle_task_message …".
  - The bot replied "Stop all canceled PACE5-A (SIVI-53) and PACE5-B (SIVI-54) before either replied DONE, and I've left both stopped."
  - The sidebar preview updated to "Stop all canceled PACE5-A (SIV…". Screenshot: `loop-4/retest-p2-5-stop-all-wakeup.png`.
- **Icon:** the inline line reads "◎ SIVI-53 and ◎ SIVI-54 canceled · worked for 44s". The stop-circle icon is distinct from ○ (`loop-4/retest-p2-5-icon-zoom.png`).
- **Resume:** I asked "resume PACE5-A only".
  - Thread `c863b3ed` got turn 2 (`origin = agent`) at 23:56:02.761Z, which replied `DONE-RESUMED`.
  - SIVI-53 went from canceled to completed. SIVI-54 stayed canceled.
  - Still 60 threads and 54 delegations, and the newest key is still SIVI-54, so no new SIVI was created (`loop-4/retest-p2-5-resumed-canceled.png`).

### #63: interrupted previous turn context: PASS

- **⌘Q case:**
  - Probe turn 34 was streaming 1500 words on B-tree splits. I pressed a real ⌘Q at 23:59:57Z, after 2,186 characters had streamed, and relaunched at 00:00:12Z.
  - My first message, "Did you answer my last question?", became turn 35. No system turn came in between, and `owed_wakeups` = 0.
  - The bot replied: "Only partly. A Scuttle restart cut it off about 350 words in, partway through "Only when the total free space is too small does the page become". … Want me to continue from there?"
  - There was no apology for "No response requested." Screenshot: `loop-4/retest-l4f-restart-awareness.png`.
  - The session JSONL (`1344269f…`) contains `<scuttle_previous_turn_interrupted> Your previous turn was cut off when Scuttle restarted. The user saw this much of it (2186 characters, …)`.
- **Esc case:**
  - I pressed Esc 28 s into turn 32 (4,328 characters).
  - Turn 33 asked "Did you finish your last answer?". The bot replied: "No, it was cut off mid-sentence about 700 words in … Checkpoints and the wal-index were never covered."
  - The JSONL contains `<scuttle_previous_turn_interrupted> Your previous turn was stopped mid-response. The user saw this much of it (4328 characters …)` (`loop-5/l5-r2-03-esc-awareness.png`).

### #65: streamed output tokens on interrupted turns: PASS

Every Loop 5 interrupted turn (7 of them) has exactly 1 perf row. Cost, input, output, cache read and cache write are equal between `turns`, `model_performance_runs` and `cost_detail_json.turnTotals`.

| Thread | Turn | How it ended | Chars | `turns.cost_usd` | perf `cost_usd` | Output (turn) | Output (perf) |
|---|---|---|---|---|---|---|---|
| Probe `a5d20123` | 32 | Esc | 4328 | 0.132516 | 0.132516 | **1082** | 1082 |
| Probe `a5d20123` | 34 | ⌘Q | 2186 | 0.117315 | 0.117315 | **547** | 547 |
| SIVI-52 `ff5765dc` | 1 | ⌘Q | 1150 | 5.421842 | 5.421842 | 48481 | 48481 |
| SIVI-52 `ff5765dc` | 3 | steer | 337 | 0.897216 | 0.897216 | 5620 | 5620 |
| SIVI-53 `c863b3ed` | 1 | Stop all | 0 | 0.175596 | 0.175596 | 131 | 131 |
| SIVI-54 `277f6158` | 1 | Stop all | 0 | 0.175621 | 0.175621 | 134 | 134 |
| SIVI-58 `98855065` | 1 | ⌘Q | 0 | 0.177083 | 0.177083 | 134 | 134 |

- Output tokens now track the streamed text at about characters ÷ 4 (Loop 4 recorded 1–8).
- Totals since 23:46Z: completed 36 turns, $8.2445 = $8.2445. Interrupted 7 turns, $7.097189 = $7.097189. 0 turns without a perf row.
- **Caveat (L5-F, P2, predates #65):** the *next* completed turn after a process restart can be priced $0 in both tables. See `../loop-5/findings.md`.

### #68: View Bot layout and fresh hit counts: PASS

- **Layout:** at 1440×940, Builder → View Bot → expand "11 memories". The dialog stays inside the window, the memory list scrolls inside the body, and the Remove bot and Save footer stays visible (`loop-4/retest-l4b-viewbot-fits.png`).
- **Fresh hits:**
  - Builder used its memory recall tool for "KUMQUAT", and `agent_memories.hit_count` went from 1 to 2 at 00:03:18.714Z.
  - I reopened View Bot in the same launch. The row reads "fact · 2 hits · updated 1h ago" (`loop-4/retest-l4g-fresh-hits.png`).
  - After ⌘Q and a relaunch, "Loop 5 canary codeword" showed "1 hit", the same as the DB (`loop-5/l5-r3-08-memory-ui-after-restart.png`).
- **Still open, not in this PR's scope (L4-A):** closing View Bot leaves the transcript scrolled far up (`loop-5/l5-r1-06-l4a-before.png` → `l5-r1-07-l4a-after.png`).

### #67: macOS labels, autocorrect, model stack: PASS

- **Labels:** the AX tree of Settings → Shortcuts has 0 "Ctrl", "Alt" or "Shift" strings.
  - Shortcuts shows ⌘K, ⌘B, ⌘⇧N, ⌘,, ⌃Tab, ⌃⇧Tab, ⌥[ ], ⌥W, ⇧Enter, ⌥Enter and ⌘⇧D (`loop-4/retest-n6-macos-shortcuts.png`).
  - General shows "⇧Enter for new line" and "⌥Enter queues".
  - The search button's AX label is "Search (⌘K)" (`loop-4/retest-n6-search-tooltip.png`).
  - The composer `+` menu shows "Upload attachment ⌘/" (`loop-4/retest-n6-composer-plus-menu.png`).
- **Autocorrect:** typing "Sivir " and "Sivir UI is great " keeps "Sivir", with only the spellcheck underline (`loop-4/retest-l4c-sivir-typed.png`). The stored Round 1 message keeps "Sivir UI" (`instr(…,'Savior')` = 0).
- **Model stack:**
  - Global → Nano → Claude Opus 5.5: the popover closed on the pick.
  - "Set all sizes" → Claude Opus 5.5 set all 7 sizes, and the DB global row has every size at `claude-opus-5-5`/high (`loop-4/retest-p2-9-model-stack.png`).
  - I used Clear all at the end.
- **Out of scope (new in Loop 5):**
  - ⌥[, ⌥] and ⌥W are listed but don't work on macOS (L5-D).
  - Two spaces still become ". " (L5-A).

### #66: steer markdown, search, tool cards: partial FAIL

- **Steer: PASS.**
  - The mid-turn `scuttle_task_steer` returned `delivery: new_turn`.
  - The SIVI-52 bubble shows "Message from your parent while you work:" followed by a bold **Accessibility** and an inline-code `data-testid`, with no raw `**` or backticks (`loop-4/retest-n8-steer-markdown.png`).
  - The idle follow-up bubble renders the same way (`loop-4/retest-n8-followup-markdown.png`).
- **Search snippets: PASS.** There are no raw `**`, backticks or `scuttle-thread://` targets, and matches are highlighted as whole tokens (`loop-4/retest-l3e-search.png`, `retest-l3e-search-rating.png`).
- **Search authors: FAIL.**
  - Delegation briefs written by the bot (SIVI-50, SIVI-47, SIVI-36, SIVI-15) are still labeled "You".
  - The bot's steer into SIVI-52 is labeled "Agent", not "Sivir Builder". System notes are correctly labeled "Scuttle".
  - Screenshots: `loop-4/retest-l3e-search.png`, `retest-l3e-search-pressed-stop-all.png`, `retest-l3e-search-canary-l5-steer.png`.
  - Cause: `SearchMessagePreview.tsx` maps the turn's origin to the label (`user`→"You", `agent`→"Agent"), but a worker's first turn (the brief) is stored with `origin = user`.
- **Tool card: PASS.**
  - In Ask mode, "Approve Scuttle: Create Scheduled Task" shows the rows "Name: L5 card probe / Prompt: Say hi to the user. / Cron expression: 0 9 * * *" (`loop-4/retest-l4h-tool-card.png`).
  - I denied it, the tool returned "Denied by user.", and `scheduled_tasks` = 0.
- **Plan preview: shows the plan text now.** It's raw markdown (`#`, `##`, backticks) under the title "Approve ExitPlanMode" (L5-C, P3, `loop-4/retest-l4h-plan-card.png`). I denied it, and no worker started.

## 4. Screenshots

**Loop 4 run** (build `5073b15`, in `loop-4/`):
- `l4-00-frame.png`
- `l4-01…06`
- `l4-r1-01…04`
- `l4-r2-01…27`
- `l4-r3-01…08`

**Retest** (build `9cdcf1c`, in `loop-4/`):
- `retest-p2-5-stop-all-wakeup.png`, `retest-p2-5-icon-zoom.png`, `retest-p2-5-resumed-canceled.png`
- `retest-l4f-restart-awareness.png`
- `retest-l4b-viewbot-fits.png`, `retest-l4g-fresh-hits.png`
- `retest-n6-macos-shortcuts.png`, `retest-n6-search-tooltip.png`, `retest-n6-composer-plus-menu.png`, `retest-l4c-sivir-typed.png`, `retest-p2-9-model-stack.png`
- `retest-n8-steer-markdown.png`, `retest-n8-followup-markdown.png`
- `retest-l3e-search.png`, `retest-l3e-search-rating.png`, `retest-l3e-search-canary-l5-steer.png`, `retest-l3e-search-pressed-stop-all.png`
- `retest-l4h-tool-card.png`, `retest-l4h-plan-card.png`

**Supporting retest evidence** (in `loop-5/`):
- `l5-r2-02-esc-before.png`, `l5-r2-03-esc-awareness.png`
- `l5-r3-01-before-cmdq.png`, `l5-r3-02-relaunch-raw.png`
- `l5-r1-06-l4a-before.png`, `l5-r1-07-l4a-after.png`
- `l5-r2-04-settings.png`, `l5-r2-05-shortcuts-bottom.png`
- `l5-r2-07…09` (model picker)
- `l5-r3-08-memory-ui-after-restart.png`

All of these are on both the Mac mini and this machine under `~/scuttle-dogfood/`.
