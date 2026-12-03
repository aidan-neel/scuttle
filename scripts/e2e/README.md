# Scuttle E2E driving and inspection tooling (dev only)

These scripts start the real `@scuttle/server` and the real web UI, open them in headless Chromium, and drive the UI the way a user would. They check the DOM, layout, console, network, WebSocket traffic, and SQLite state.

Each run gets its own isolated state. The scripts never touch `apps/server/.scuttle/state.sqlite` or `~/.scuttle`.

```bash
bun scripts/e2e/run.ts --scenarios                         # full scenario suite
bun scripts/e2e/run.ts --scenarios --only 1,4,11           # a subset
bun scripts/e2e/run.ts --scenarios --web dist              # against apps/web/dist instead of Vite
bun scripts/e2e/run.ts --scenarios --desktop-bundle <dir>  # against a compiled desktop bundle
bun run desktop:verify                                     # compile, check and test the desktop app
bun scripts/e2e/run.ts --scenarios --keep-temp             # keep temp DB/logs for inspection
bun scripts/e2e/run.ts --dogfood --rounds 10               # real Opus 5.5 High agent inside Scuttle
bun scripts/e2e/run.ts --dogfood --allow-pr --project ~/code/app
bun scripts/e2e/run.ts --steer                             # steer a real agent mid-run in Chromium
bun scripts/e2e/scenarios.ts --only 3                      # same as run.ts --scenarios
bunx tsc -p scripts/e2e/tsconfig.json --noEmit             # typecheck
```

Screenshots and `scenarios-report.json` go to `--screenshots-dir`. If you don't pass one, they go to a fresh `$TMPDIR/scuttle-e2e-artifacts-*` directory. The run prints the path at the end.

## Desktop bundle

`bun run desktop:verify` (`verifyDesktop.ts`) compiles the desktop app into a private stage directory, checks the bundle layout (`desktopBundle.ts`), and runs every scenario with the bundle's `wsl-server/server.mjs`, `views/mainview` and `astack`. The run fails unless all scenarios pass. It deletes the stage directory, and it keeps screenshots only after a failure or when you pass `--screenshots-dir`. In WSL the stage directory is in the Windows `Temp` folder, so the run never touches the installed app or the `desktop:compile` stage. On Linux and macOS it builds into `apps/desktop/build`.

It does not launch the Electrobun shell, so it does not cover the window, WebView2, or the preload bridge.

## Isolation

`harness.ts` creates a fresh `$TMPDIR/scuttle-e2e-XXXX/` for each run, containing:

- `state.sqlite` → `SCUTTLE_DB_PATH`
- `data/` → `SCUTTLE_DATA_DIR`. Worktrees land in `data/worktrees`.
- `home/` → `HOME` for the server process. Nothing is written to the real `~/.scuttle`.
  - Scenario mode symlinks only tool directories (`.gitconfig`, `.local`, `.bun`, `.cargo`, `.rustup`).
  - Dogfood mode also links provider credentials (`.claude`, `.codex`, `.config`, `.ssh`, …).
  - Neither mode links `.scuttle`.
- `server.log`, `server.stderr.log`, `vite.log`: process output
- `vite.e2e.config.mts`: wraps `apps/web/vite.config.ts` with a private `cacheDir`, so the run doesn't disturb your running dev server's dependency cache.

The server binds to port 0 (`SCUTTLE_PORT=0`), and Vite binds to a free port. Inherited `SCUTTLE_*` variables are stripped, except `SCUTTLE_CHROMIUM_PATH` and `SCUTTLE_ASTACK_DIR`. On teardown, the harness closes the server's stdin (`SCUTTLE_EXIT_ON_STDIN_EOF=1`), sends SIGTERM, removes worktrees and runs `git worktree prune` on their repos, and deletes the temp dir (unless you pass `--keep-temp`). `assertIsolatedPath` refuses to run if a path resolves into a real Scuttle state directory.

## Files

| File                                                                               | Role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `harness.ts`                                                                       | Boots the isolated server and web UI (`vite`, `dist` or a compiled desktop bundle). Provides `api`/`apiOk` HTTP helpers, an `events()` WebSocket recorder with `waitFor`, read-only `sqlite()`, and `stop()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `cdpDriver.ts` + `cdpDiagnostics.ts`                                               | Reuses `CdpBrowserEngine`/`findChromium` from the server. `Page` records console errors, page exceptions, failed or ≥400 requests, and WebSocket frames. It supports left/right/middle clicks, hover, typing, key chords, wheel scrolling, rects, computed styles, `pick()` (find elements by text or aria-label), `sampleRect()` (per-frame position and height sampling to catch layout jumps), the layout-shift score, and PNG screenshots.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `fakeAcpAgent.ts`                                                                  | A scripted ACP agent registered as an `acp-registry` provider, so scenarios run real turns with no LLM. Prompt directives: `[slow:N]` streams for N seconds (cancellable, which makes steering testable). `[links]` emits a PR URL and the issue key `QA-7`. `[thread:<id>]` emits a subagent link. `[tool]` emits a tool activity. `[permission]` asks for permission and waits for the answer. `[fail]` ends the turn with an error. `[image:PATH\|ALT]` writes that Markdown image, `[send:PATH\|CAPTION]` calls `scuttle_send_image` through the real stdio bridge, and `[send-inline:PATH\|CAPTION]` also pastes the Markdown it returns. `[mcp:TOOL\|BASE64_JSON]` calls any Scuttle MCP tool and prints its result. `[stream:PATH]` streams that file one character at a time and rests a second at each `⏸`. The reply echoes `model=<id>`, so tests can verify model switches. |
| `fixtures.ts`                                                                      | Creates a temp git repo, installs the fake provider, creates projects, threads and agents, and waits for idle/running.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `scenarioKit.ts`                                                                   | Scenario types and the runner (fresh page per scenario, checks, notes, screenshots, diagnostics), plus shared UI helpers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `scenarios{Ui,Flow,Crew,CrewIdentity,Worktree,WorktreeSettings,Issues,PrWatch}.ts` | The 53 scenarios, with `scenarios{IssueSheet,Composer,Tabs,AgentRemoval,Themes,EdgeWorktree,EdgeProjects,AutoScroll,Media,ComposerImages,Swarm,Bounce,SettingsReturn,Panels,PanelLayout,RunState,Voice,VoiceThreads,Waiting,Keys}.ts`. `scenarios.ts` collects them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `agentPurge.ts` + `agentRemovalUi.ts`                                              | Records everything an agent owns and verifies none of it survives removal; drives the profile dialog.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `dogfoodAgent.ts` + `dogfoodTeardown.ts`                                           | Dogfood runner and its cleanup (see below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `dogfoodArtifacts.ts`                                                              | Saves transcripts, friction reports, thread state, and server logs for dogfood and steer runs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `steerLive.ts` + `steerProbes.ts`                                                  | Live mid-run steering check against a real agent (see below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `desktopBundle.ts` + `verifyDesktop.ts`                                            | Resolves and checks a compiled desktop bundle; the `desktop:verify` command.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `run.ts`                                                                           | CLI entry point.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

## Scenarios

1. Composer: Up/Down recalls history; drafts are stored per thread in localStorage and come back after a route switch or a full reload.
2. Tabs: right-click → "Close tab" works, middle-click closes a tab, tabs have no X buttons, and the top bar shows no working spinners while a thread runs.
3. ScrollRuler is gone from the DOM and from the source tree.
4. The header doors read Changes, Pull request, Browser in that order, and the side-panel toggle is the rightmost header control. Each door's height is within 1px of the toggle's and centred with it. The toggle doesn't move when the panel opens.
5. The tab bar doesn't move vertically while the conversation scrolls or the composer grows. Tabs share one baseline after horizontal scrolling. The active-tab indicator doesn't jump. Cumulative layout shift stays under 0.05. Viz cards use MorphHeight (checked statically).
6. Compact-At save shows a checkmark and the value persists. Create Agent shows a checkmark and "Created".
7. Starting voice input doesn't shift the composer or change its height. The voice pill sits on the toolbar row. VoiceQuickSetupDialog's height morphs without jumps.
8. Deleting an agent leaves zero rows in any `agent_*` table, the FTS index, `model_tier_configs`, threads or turns, and `PRAGMA foreign_key_check` is clean.
9. Delegated worker threads don't appear in the sidebar or tabs until you click into them.
10. Inline links: a PR URL renders as `#42`, subagent and issue links render, and each opens a HoverCard. The issue link goes to `/issues?issue=QA-7` and opens the drawer. The scenario answers the PR read in-page with `stubPrRead` (the isolated HOME has no forge login), as does scenario 20; any other scenario that hits a failing `/api/pull-requests/read` fails.
11. Steering mid-run shows the new user turn immediately, marks the old turn `interrupted`, and the steer completes as its own turn.
12. Model, runtime and branch can all be changed mid-run (pickers stay enabled, PATCH succeeds). The running turn keeps its model, and the next turn uses the new settings.
13. Worktree: it is created under the isolated HOME, shows up in `git worktree list`, and is on a `scuttle/*` branch. Handoff to local and back works. Deleting the thread removes the worktree.
14. Crew links: a delegation gets a `PREFIX-N` key; its inline link shows the key with a glyph in blue, and hovering opens a hover card with header, title, meta and summary rows.
15. Crew lifecycle: the centered lifecycle line updates live from running to finished, and the worker thread opens with a brief card that shows the title, the crew key, and the brief.
16. New-thread checkout mode: a git project defaults to New worktree with a base-branch picker; the menu lists New worktree, Existing worktree (with a picker of linked worktrees) and Local checkout; creating a thread in a new worktree sets `runtime: worktree` and the location chip shows it.
17. Worktree location popover: hand off to a new worktree branch and switch back, attach an existing worktree, refuse to remove a worktree in use, and remove a clean one after confirmation.
18. Worktree settings and Project Setup: the branch prefix saves and survives a reload, the thread code normalizes to uppercase and shows in the projects list, and new delegation keys use that code.
19. Worker identity: workers keep their identity, parent follow-ups are labelled, sidebar text is plain, and the captain thread redirects to its agent. The agent menu shows a pending cost and opens the cost breakdown.
20. Issue drawer: keys, `scuttle-issue://` and `scuttle-thread://` URIs and PR URLs in comments render as links with hover cards, and clicking a description link doesn't open the editor.
21. Agent PR watch: the agent header's pull request door names the watched PR, and its panel lists the watch. The scenario stubs the PR listing, because the isolated HOME has no forge login.

22. Composer history: Up and Down walk several prompts and return to the unsent draft, multi-line drafts keep caret movement, and a reload while browsing keeps the draft.
23. Draft durability: a draft typed just before a reload survives, thread and agent drafts stay separate across switches, and a sent draft stays cleared.
24. Overflowing tabs: a newly opened or selected tab scrolls into view, a vertical wheel scrolls the bar, and middle-click and the context menu close tabs without autoscroll or navigation.
25. Agent removal: the profile dialog (header menu and sidebar) shows the crew count and Remove agent; removing (from either) purges REST, SQLite, worktrees, never-committed branches and checkpoint refs, closes tabs, and a second tab on the removed worker says the thread was removed without console or network errors.
26. Light theme at 900px: a custom thread code keys issues and workers, `?issue=` opens the drawer without page overflow, a bare worker key links, unknown thread and issue links say they were not found, worker turns never render ahead of the brief card, cold loads raise no skeleton warnings, and a sidebar with more agents and threads than there are placeholder samples reloads without jumping.
27. Worktree removal guards: the API refuses the main checkout (400), a worktree another thread uses (409, even with `force`) and a dirty worktree (409), and Manage worktrees shows Main checkout, In use (naming the thread) and an Uncommitted badge instead of Remove buttons.
28. Failing setup script: a handoff whose `worktreeSetupScript` exits non-zero still moves the thread, the API returns `setup.exitCode` and the combined output, and the thread view shows a dismissable warning with the exit code and an output excerpt.
29. Non-git folder: the new-thread page shows a static Local folder chip with no checkout or branch pickers, the thread and agent pages hide the worktree location controls, worktree status reports a detached local checkout, and delegation runs a local worker, all with no console errors or failed requests.
30. Unreachable origin: creating a worktree thread or handing off with `startFromOrigin: true` against a missing `origin` falls back to the local branch quickly and reports `startedFromOrigin: false`.
31. Thread code validation: the API rejects `ab`, `A`, `ABCDEFGHI` and `AB-1` with a 400 that states the rule, and Project Setup normalizes case, strips symbols, clamps length and flags codes that are too short.
32. Steer auto-scroll: a steer sent mid-run after scrolling up brings its bubble into view and lands at the bottom, output that grows after a steer stays in view, scrolling up during a run still stops following, and a crew line added under an overflowing turn scrolls into view.
33. Crew line placement: under an anchored prompt the waiting line sits right after the newest turn, less than 64px below its message and in view, the wake-up reply follows it without a blank gap, and the crew link's icon is a neutral 12-14px outline circle.
34. Images from agents: a `scuttle_send_image` result pasted inline renders as one captioned card, three local image paths in a reply are stored and render as a grid whose lightbox pages with arrow keys and the Previous and Next buttons, downloads, and closes with Escape, and images sent without Markdown still render while one both sent and pasted renders once. The images survive deleting their source files and a reload, and a text file named `.png` is neither stored nor requested.
35. Images in the composer: a pasted image sends as one loaded thumbnail with no `[Image: ...]` text in the message. It covers idle, image-only, steered and queued messages on a thread, idle and steered messages on an agent, and a new thread. A failed send puts the text and the image back in the composer.
36. Worker swarm: through the MCP tools, a Captain starts a worker in a new worktree and a second one with `shareWorktreeWith`, and the first starts a scout in its own worktree. All three use one worktree and branch, the second lists the team and messages the running first worker, which finishes its turn before it handles the message, and every worker settles.
37. Bounce turns: a worker asks its parent twice, and the Captain answers once in a reply and once with `scuttle_task_answer`. The worker gets both answers. While the Captain answers, the waiting line stays and says the worker is waiting for an answer; afterwards it lists the worker as running. While answering, afterwards and after a reload, the transcript shows no bounce turn and the sidebar subtitle keeps the Captain's last reply to the user. The finished worker's wake-up then appears as usual.
38. Header doors: every panel opens, switches and closes by mouse, B/D/P, Escape and the toggle. The toggle opens the launcher first and the last panel after that. Typing in the composer opens nothing, and a commit in the panel clears the Changes count.
39. Narrow headers: threads and agents at 1440, 1024, 768 and 390 keep every door and the active tab on screen. At 390 one tap on Close brings Stop back from each panel and it stops the run, and the toggle is a 44px target. Stop stays clickable under a stacked panel and beside a wide one. Doors clear 146px of desktop window controls.
40. Outside a Git repository the Changes and Pull request doors are disabled, and Browser still opens.
41. A permission card out of view turns the scroll pill into "Input needed" on threads, agents, and for a bounce turn the transcript hides. The pill shows and focuses the card without moving the composer, announces once, and returns to "Scroll to end" when answered.
42. A thread error without a failed turn shows above the composer, survives a reload, scrolls when long, and clears on the next run. The queued message that could not start stays queued. A failed turn shows its error once.
43. Stop stays beside Send while a run has a draft. Stop keeps the draft, Enter sends, and both are 44px targets on touch at 390.

Voice scenarios stub microphones and transcription in the page (`voiceStubs.ts`), so no device opens and no audio leaves it:

44. Voice problems: with stubbed microphones and transcription, no speech, a failed transcription, no microphone and blocked access each show above the composer without moving it, stay inside 1440, 390 and 320 px, and are announced. In a stacked thread with a 12-line draft, a question and a queue, the composer doesn't move, and Dismiss and Stop stay clickable. Try again, Dismiss and Escape work from the keyboard, a focused problem does not time out, and the draft is kept.
45. Microphone menu: the choice is made by keyboard, survives a reload and is the device recorded. Unplugging it mid-recording moves to the default, a missing one falls back, replugging restores it, choosing another switches the recording even when the old one disconnects late, one unplugged while it opens falls back, and losing the last one keeps what was heard. Names stay hidden until access is allowed, and the settings model test shows no speech without a divider or second border.

The waiting line, bare keys, panel layout and settings:

46. One waiting line: an agent starts two workers after one turn and two after the next. A single line after the newest message lists all four, oldest first. One settles and drops off. Another asks a question: during the hidden answering turn the line stays and names it, never flickers or doubles, no "Working" label shows, and the announcement does not repeat. A new user message hides the line for the agent's turn and brings it back, the line never shows beside a "Working" label, and a reload shows the same list. No earlier message says "Waiting on", and history lines never say waiting or running.
47. Bare keys: a streamed agent reply links the bare keys of this project's workers and issues, with a spinner on a running worker, and no key inside code, a link, a URL, a path, a branch name, or a longer word. Unknown keys and another project's keys stay text. No link disappears while the reply streams, and a key still being typed never links. A key whose worker starts later links without a reload, a copy gives the plain text, a typed message links its keys outside code, and no key causes a request.
48. Small windows: with a question, three queued messages or a 12-line draft, an open panel fills the whole thread area from 320x420 to 960x640. Nothing spills, covered controls take no click, Tab or number key, and Close, the toggle and one Escape close it. An agent's panel does not cover someone who is typing.
49. Behind a covering panel a question or permission shows "Input needed" in the Close bar without moving the panel. It is announced once, is a 44px target down to 320x420, and closes the panel and focuses the request.
50. Tall narrow windows stack the panel over the thread in equal halves, checked just below and above both thresholds. A draft, question, queue or permission does not move the panel, Stop and Send stay clickable, and resizing keeps the commit message, scroll and focus.
51. Settings back: it returns to the thread, agent, home or issue (with search and hash) open before settings, after section changes, a reload, the Ctrl+, toggle and at 390px. The composer draft comes back, browser back walks out, Escape stays in settings, and a direct open or a deleted thread falls back to home.

## Tab switch benchmark

```bash
bun --filter @scuttle/web build
bun scripts/e2e/tabSwitchBench.ts                          # 15 timed switches per row
bun scripts/e2e/tabSwitchBench.ts --json out.json          # also write the rows and raw samples
bun scripts/e2e/tabSwitchBench.ts --cpu-profile <dir>      # one .cpuprofile per row (slows the run)
```

`tabSwitchBench.ts` seeds pairs of threads with 1, 6 and 30 turns, opens each pair as tabs, and times clicks on the tab bar against `apps/web/dist`. A `heavy-cold` row reloads the page first, so each switch is the first visit to a 30-turn thread. Every row runs twice: `gpu` answers the app's WebGL probe the way a GPU machine does, so transitions stay on as they are on a desktop, and `software` is headless Chromium as it is.

| Column             | Meaning                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| `content`          | Click to the first painted frame that holds the target thread's last turn and composer.                   |
| `settled`          | Click to the first painted frame where both are fully opaque and the conversation is scrolled to its end. |
| `longest task`     | Longest main-thread task from the click until 700 ms later. Under 50 ms reads as 0.                       |
| `script`, `layout` | Main-thread time per switch from CDP `Performance.getMetrics`.                                            |
| `detail fetch end` | When the thread detail request finished after the click, or `cached` when the switch needed none.         |
| `errors`           | Switches that never settled, plus console errors. Any error makes the command exit 1.                     |

Rasterization is always software, and the desktop app renders in the system WebView, so treat the numbers as relative. `fakeAcpAgent.ts` answers `[paste:PATH]` with that file in one chunk, which is how the long threads are seeded.

## Steer

`--steer` clones this repo into `<screenshots-dir>/steer/clone` with pushing disabled, creates an agent on that clone with `--model` and `--effort`, and drives `/agents/:id` in Chromium. It steers while the agent is inside a long command, then checks that the steer bubble appears at once and never blinks, the superseded turn reads Stopped and its child process ends, the steered turn completes with paragraphs separated as the provider wrote them, the work duration matches after a reload, and there are no console errors, failed requests, or server stderr. It writes `steer-report.json`.

## Dogfood

`--dogfood` starts an isolated Scuttle with provider probes on and linked credentials. It points that Scuttle at `--project`, which defaults to this repo.

It creates the agent "Dogfood Opus" through the REST API: worktree runtime, Claude `claude-opus-5-5` at effort `high`. It sets the project's worktree setup script to `bun install --frozen-lockfile && bun --filter @scuttle/web build`, so new worker worktrees can typecheck. It then runs `--rounds` polish rounds. Each round asks the agent to:

- pick one polish item
- delegate the work to a worker and review the result
- run the relevant checks
- exercise Scuttle's own tools on purpose (capabilities, worktree status and list, `scuttle_issue_create`/`scuttle_issue_update`, `scuttle_memory_save`/`scuttle_memory_list`, `scuttle_delegate_task`, ending the turn until the wake-up, task status)
- end with a `## Friction Report` that lists every friction point it hit

`--runtime local` creates the agent on the project's local checkout instead of a worktree and adds a first round: the agent dirties one tracked file and adds one untracked file, calls `scuttle_worktree_handoff`, and checks that both changes and the setup script's output landed in the new worktree. Handoff moves uncommitted changes, so point `--project` at a disposable clone (`git clone --local . /tmp/scuttle-clone`, then `git -C /tmp/scuttle-clone remote set-url --push origin DISABLED`), never at a checkout you are working in.

`--thread-code`, `--setup-script` and `--prompt-file` set the project's thread code, replace the default setup script (for example with one that fails on purpose), and send a single custom prompt instead of the handoff and polish rounds.

Pushing and opening a PR are outward-facing, so the agent only does them when you pass `--allow-pr`. After each round, the runner polls the primary thread and the agent's delegations until everything has been idle for 10 seconds.

Artifacts go to `<screenshots-dir>/dogfood/`:

- `transcript.md`
- `friction.md`
- one `thread-*.json` per thread
- `state.json` (agent detail and PR watches)
- `ws-events.json` (counts by event kind)
- `ui-errors.txt`
- `screens/*.png`
- `<branch>.diff` for each worker worktree that changed files

At teardown the runner saves those diffs, then deletes the agent and project through the API so Scuttle removes its worktrees. It force-removes any worktree still on disk, prunes, deletes only the branches and checkpoint refs this run created, and never touches the remote. With `--keep-temp` it saves the diffs but skips the cleanup, so you can inspect the state; remove the worktrees and branches yourself afterwards.
