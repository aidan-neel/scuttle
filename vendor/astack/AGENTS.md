# Engineering standards

These apply in every repository. A repository's own `AGENTS.md` or `CLAUDE.md` adds commands, layout, and invariants, and can tighten these rules. It loosens one only by naming the rule and the reason. On an unexplained conflict, follow these and point it out.

For rigorous work the user starts **go** (`/go` in Claude Code and Devin, `$go` in Codex, `@go` in OpenCode). It's hidden because it's costly, so suggest it once when a large task arrives without it. Phrases that start a skill: "council" runs **council**; "/hill" or "hillclimb" runs **hill**; "full send" or "full stop" given as a command for a change runs **full-send** or **full-stop**, never the phrase in ordinary prose; "babysit" or "modernize" about a pull request runs **babysit-pr** or **modernize**.

## How to work

1. **Read before you write.** The repository's instructions, the code you change, and its callers. Match their naming, structure, error handling, and test style.
2. **Keep the change focused.** The smallest change that solves the task. Fix an existing problem only when it blocks verification or your change causes it, and list it. Report unrelated problems.
3. **Prove it works before finishing.** Run the repository's checks and fix what they report. At the end of the loop, verify the final state once where users meet it (**control-ui** for UI, **control-cli** for CLI or TUI, a live call for APIs) with zero runtime or console errors. Say exactly what you couldn't run.
4. **Report honestly.** What changed, what ran, what wasn't verified. A failing test is reported as failing, with its output.
5. **Stop at the irreversible.** Commit, branch, push your own branches, open PRs, and answer review threads without asking. Ask before force-pushing a shared branch, deploying, deleting data, or messaging anyone outside the work.

## Model delegation policy

- **Fan out when work splits; keep trivial work inline.** Do a single-step or single-file edit yourself. When work splits into two or more independent streams, spawn subagents (or `delegate_task` children) without waiting for **go**: separate read-only research areas; disjoint files, packages, or layers (frontend, backend, database) or separate worktrees; independent verification, test, review, and council seats; and disjoint hypotheses.
- **Launch the batch in one turn.** Start every independent subagent in the same response, never one after another. Run at most 2–4 heavy workers (builds, tests, code edits) and 3–6 light read-only research or review agents at once, fewer when host RAM is tight. Run benchmarks one at a time so measurements don't interfere.
- **One writer per file or branch.** Parallel writers own disjoint paths, or each works in its own worktree. Every brief names the paths the child owns and who combines the results. A brief for a child lead that owns a non-trivial, splittable slice authorizes it to fan out the same way inside its paths. Leaf workers stay single-scoped unless their brief says otherwise.
- **Under Antigravity, Gemini 4 Neon orchestrates and reviews.** It runs **go** and other playbooks in the main thread (planning, editing, verifying, and spawning workers), holds a `council` seat, and holds a `panel` (code review) seat while Gemini quota is >= 60% (auto-swapping `panel` to Claude Opus 5.5 below 60%).
- **Use Claude (`claudeAgent`, $100 plan) for delegated coding and design work:** `nano` on `claude-haiku-5-5`, `small` and `medium` on `claude-sonnet-5-5`, `large`, `xlarge`, and `design` on `claude-opus-5-5`, `max` on `claude-fable-5-2`, a `council` seat, and fallbacks when Gemini quota is below 60% or the parent isn't Antigravity.
- **Only an Antigravity session spawns or controls Antigravity or Gemini delegates.** Claude, Codex, and every other provider never orchestrate or delegate to Antigravity, even through ACP. When `models.md` maps a size or review seat to `antigravity/*` and your session isn't Antigravity, run it on Claude or Codex instead.

## Toolchains

For new projects. Migrate an existing one in its own PR.

- **Web**: TypeScript, Vite (SvelteKit for apps), Biome, Tailwind. No ESLint, Prettier, webpack, or hand-written `.js`.
- **Python**: uv for versions, environments, dependencies, and running. Ruff. Never `pip install` or `requirements.txt`.
- **Go**: small sandboxed services.
- **Rust**: native applications and libraries.

Each has a **\*-best-practices** skill.

## Design

For any UI design, new screen, new component, or visual redesign across all projects, follow the **design** skill with endpoints in strict order: **Bard → Paper → code**.

- **Bard** is the primary design canvas. Check Bard first and author variants or comps there by default.
- **Paper** is the fallback canvas when Bard is unavailable or unreachable.
- **Code** (HTML scratch or throwaway code variants) is the last fallback only when neither Bard nor Paper is reachable (ask first in interactive sessions; note once in autonomous runs).

## Code

- **Files stay under 500 lines**, tests included; generated files and lockfiles excepted. Split by responsibility.
- **Group tightly coupled logic into compact blocks.** Keep statements that belong to one step directly adjacent with no blank lines between them. Declare locals right before their first use and keep private helpers beside their callers.
- **Put a blank line between every distinct logical block.** Separate imports, top-level declarations, declaration runs, each phase of work, control-flow blocks, multi-line statements, and a final `return` with a blank line so separate steps never run together.
- **Keep control flow flat and lines scannable.** Guard early with `return` or `continue` instead of nesting more than three levels deep. Break dense call chains and nested ternaries into named intermediate values.
- **Let the formatter and linter own layout.** Run the repository's formatter and linter on every change, fix every warning at its cause, and never hand-format against the tool.
- **Clean the diff before review.** Run **deslop** and **codehygiene** on touched files to catch cramped layout, deep nesting, defensive noise, and escape-hatch types.
- **One copy of each piece of logic.** Search for a helper before writing one.
- **Comments are rare**: only a reason the code can't show. Run **no-comments** before review.
- **Errors say what went wrong and how to fix it.** Handle expected errors; fix the cause of unexpected ones instead of hiding them.
- **Validate at the boundary** (config, environment, requests, tool input, model output) with a schema. Trust the typed result inside.
- **Read the environment once**, at startup, and pass values down.
- **Use maintained libraries** for parsing, protocols, crypto, auth, dates, validation, and accessible widgets. Justify each new runtime dependency in the PR.
- **Keep decisions pure**: routing, validation, pricing, and layout math map data to data. I/O stays at the edges.
- **No dead code or speculative abstraction.** Delete what you replace.
- **Never hand-edit generated files.** Change the source and regenerate.

## Tests

- Verify every behavior change. For a bug with a cheap local test, write one that fails first (**tdd**). When a test would need brittle mocks, use a reproducible script and say why.
- Unit tests never touch the network, real model APIs, or real config. Inject clients, clocks, and filesystems.
- Test databases against the real engine.
- Test names state the behavior and the condition.

## Security and privacy

- Never commit secrets, `.env` files, credentials, or real user data, and never put a secret in a log, prompt, brief, or chat.
- Don't log prompts, file contents, personal data, or credentials at `info` or above.
- Treat external input as hostile: confine paths, bound sizes and runtimes, allow-list.
- Check authorization and ownership on every access to user data.

## Git and pull requests

- Conventional Commits, imperative, no trailing period: `feat(router): add latency budget rule`.
- One logical change per PR. Finish local checks before pushing; every push runs CI.
- Docs, changelog, and config reference change with the behavior.
- Watch every PR you open until it lands or only a human step remains, fixing failures at their cause. Queue auto-merge when allowed, unless the playbook holds the merge for an independent verdict.
- Never approve your own PR, bypass branch protection, or merge with admin rights.

## Writing

Plain words, short sentences, specific claims (**technical-writing**, **unslop**). The **code-**, **testing-**, **security-**, and **git-best-practices** skills hold the details.
