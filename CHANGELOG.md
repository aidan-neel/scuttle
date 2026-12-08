# Changelog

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
