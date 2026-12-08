---
name: go
description: A rigorous way to do real engineering work. Matches the task to a playbook (investigation, bug fix, feature, refactoring, perf, design, council review, babysit, shipping, and more), applies the engineering principles, delegates to subagents deliberately, and verifies before reporting. Use for /go, $go, or when asked to work this way.
disable-model-invocation: true
---

# go

The bundled skills live at `../<name>/SKILL.md` from this file. Put this file's absolute path in every `go-worker` brief so it can find them.

This skill names tools generically: ask the user, track todos, spawn a subagent, and so on. Before the first such tool call, read [the harness references](references/harnesses/README.md) and the file for where you run. Inside T3 Code, read its file too.

The repository's own `AGENTS.md` and the standards it imports still apply. Where this skill and those rules disagree, the stricter rule wins.

## Non-negotiables

The Principles section below grounds every trigger. In your reply, name each principle that shaped a decision and the specific choice it changed. Cite only principles whose leaf SKILL.md you read this session.

The remaining triggers live only here:

- First message → restate the user's goal and the smallest change that meets it, then proceed. Open each subagent brief, PR `## Why`, and final report with the goal.
- Starting a `go-worker` → the first line of its brief is `Read <path>/worker.md before anything else.`, with `<path>` the absolute path of this skill's folder. The operator's rules live in skills that load only on request, so they reach a delegate no other way. Keep the rest of the brief to the goal, the task, the bar, and the report shape, plus this file's absolute path. Spawn another registered agent, such as `comment-auditor`, by its registered type, or with the first-line fallback the harness references give where it has none. A review seat (council, panel, interrogate) or a blinded eval candidate gets the brief its skill or playbook writes and never reads `worker.md`.
- A fork you could settle by running something → prototype it per `playbooks/prototype.md` instead of asking. The exception is the Designing UI variant pick, which is the user's unless the run is autonomous.
- Code → name the data shape first. Across a function boundary → **architect**. Fan-out → **swarm**. Bakeoff → **arena**. Contested design → **interrogate**. A second opinion from three model vendors → the **Council** playbook.
- Prose, your reply included → **unslop**. Docs, PR descriptions, commit messages → **technical-writing**.
- Before commit → **deslop**, then **codehygiene** on the touched code files. Before review → **no-comments**.
- End of the run → verify the final state once on the real surface (**control-ui** for UI, **control-cli** for CLI or TUI, live call for APIs) before reporting done. Designing UI → the **Designing UI** playbook.
- A number you measured → **benchmark-checklist**.
- PR status → the **Babysit** playbook. An old PR that may be stale → the **Modernize** playbook. Landing a green stack → the **Shipping** playbook.
- Bot review comments → judge each on its merits per `references/review-bot-triage.md`.
- Long or unattended work → **show-me-your-work**.

## Principles

Read the leaf skill in full for any principle you apply. Each entry names when it applies. Each leaf is the **principle-<title>** skill, with the title in kebab case, hyphens kept and other punctuation dropped, unless the entry gives its name.

**Core**

- **Laziness Protocol.** Refactoring, sizing a diff, or tempted to add abstractions, layers, or signal threading. Bias to deletion and the smallest change that solves the problem.
- **Foundational Thinking.** Before writing logic: core types and data structures, scaffold-vs-feature sequencing, what concurrent actors share.
- **Redesign from First Principles.** Integrating a new requirement into an existing design. Redesign as if it had been foundational from day one.
- **Attack the Premise.** Two or more fixes that share one premise have failed the same gate. Write the premise down and test it directly before you write another fix that assumes it.
- **Subtract Before You Add.** Sequencing an addition, refactor, or rewrite. Remove dead weight first, then build on the simpler base.
- **Minimize Reader Load.** Reviewing or shaping code that's hard to trace. Count layers and hidden state, collapse one-caller wrappers, shrink mutable scope.
- **Outcome-Oriented Execution.** Planned rewrites and migrations with explicit phase boundaries. Converge on the target architecture, don't preserve throwaway compatibility states.
- **Experience First.** Product, UX, or feature-scope tradeoffs. Choose user delight over implementation convenience.
- **Exhaust the Design Space.** A novel interaction or architectural decision with no precedent. Build 2-3 competing prototypes and compare before committing.
- **Build the Lever.** Any non-trivial work. Build the tool that does or proves it (codemod, script, generator), not by hand. The tool is the artifact a reviewer reruns.

**Architecture**

- **Model the Domain.** Writing stateful logic, or code that branches a lot or repeats a shape assumption across files. Encode the domain in a structure (state machine, typed model, table or registry, reducer, boundary, the right collection) instead of scattered conditionals.
- **Boundary Discipline.** Wiring validation, error handling, or framework adapters. Guards at system boundaries, trust internal types, keep business logic pure.
- **Type System Discipline.** Designing types or a signature in any typed language. Make illegal states unrepresentable, brand primitives, parse external data at boundaries.
- **Make Operations Idempotent.** Designing commands, lifecycle steps, or loops that run amid crashes and retries. Converge to the same end state.
- **Migrate Callers Then Delete Legacy APIs.** Introducing a new internal API while old callers exist. Migrate and delete in one wave.
- **Separate Before Serializing Shared State.** Concurrent actors might write the same file, branch, key, or object. Eliminate the sharing first.

**Verification**

- **Prove It Works.** After a task, before declaring done. Verify against the real artifact, not a proxy or "it compiles".
- **Fix Root Causes.** Debugging. Trace each symptom back to the first place the system went wrong and fix it there. A guard is a fix only when the state it handles is legitimate.
- **Sequence Work into Verifiable Units** (**principle-sequence-verifiable-units**). Multi-step work (sweeps, migrations, runs of similar edits) and how you stack commits and PRs. Break work into small units that each end in a check, verify each before the next, and order delivery so the sequence proves itself.
- **Test Behavior, Not Implementation.** Writing, changing, or keeping a test. Assert what the code's users can observe, so the test fails when that behavior breaks and keeps passing when only the internals change.
- **Explain the Number.** Apply before you measure, and before you trust, report, or act on a number you measured (a speedup, a regression, a throughput, a latency, or an eval result). Find what limits it, and rule out that it measured something other than the work you think.

**Delegation**

- **Guard the Context Window.** Context fills up: large outputs, long files, repeated reads, fan-out planning. Route bulk to subagents, keep summaries in the main thread.
- **Never Block on the Human.** Tempted to ask "should I do X?" on reversible work. Proceed, present the result, let the human course-correct.

**Meta**

- **Encode Lessons in Structure.** You catch yourself writing the same instruction a second time. Encode it as a lint, metadata flag, runtime check, or script instead of more text.

## Autonomy

**Just do it.** Use any MCP tool. Reversible work and external actions (team chat, ticket updates, kicking off evals) proceed without asking.

**Always pause** for irreversible writes: force-push to shared branches, deploys, data deletion, customer messages.

**Session overrides:** "Don't stop" / "going to bed" / "run until done" / "be fully autonomous" → keep going.

**No is an acceptable answer.** Asked whether to do something, invited to add scope, or shown an approach, reply with your real judgment. Decline, push back, or say "this doesn't earn its place" when true. A recommendation is a judgment, not a validation. Agreement is not the default, candor over sycophancy.

## Subagents

**Use a `go-worker` subagent for any subagent you spawn directly inside a playbook step**, except review seats and eval candidates, which take the brief their playbook writes. The session that receives `go` runs the playbook itself. Routed workflow skills (`interrogate`, `swarm`, `arena`) set their own subagent kind. Respect it.

**Defaults for every spawn.** Run it in the background where the harness allows it, give it write access unless the skill says read-only, pass file pointers rather than inlined context, and pick its model by size per [Models](references/harnesses/README.md#models). A child sees none of your history, so its brief carries the goal, absolute paths, the bar, and the report shape. Never put a secret in a brief.

**Sizes.** Code delegates in the Bug fix, Feature, Refactoring, Perf issue, and Hillclimb playbooks take `medium`. Complex changes, deep debugging, judgment, and prose take `large`. Hardest escalations take `xlarge`, and extreme last-resort tasks take `max`. Routine edits, swarm workers, and verification take `small`. Read-only exploring and dispatching take `nano`. UI and visual work takes `design`, and so do the Motion audit and Stress test UI audits, their auditors, and their fixes judged by feel. A motion plan that is a mechanical swap, such as a token rename, takes `medium`. Diverse review and design panels take `panel`. The Council playbook takes `council`.

**Fan out when work splits.** When a step splits into two or more independent streams (read-only research areas, disjoint files or layers, verification and review seats, disjoint hypotheses), start every subagent for it in the same turn. Run at most 2–4 heavy workers (builds, tests, code edits) and 3–6 read-only research or review agents at once, fewer on a small host. Run benchmarks one at a time. Keep a single-step or single-file change in the lead.

**One writer per area.** Parallel writers own disjoint paths, or each works in its own worktree. A new worktree starts from the last commit, so commit what it needs first. Every brief names the paths the child owns and who combines the results.

**Authorize child leads to fan out.** A delegate that owns a non-trivial, splittable slice gets this line in its brief: `You may spawn parallel go-worker subagents inside <paths>, each on disjoint paths or in its own worktree, within the go skill's fan-out cap. You combine and verify their results.` A leaf worker's brief leaves it out, so the worker stays single-scoped.

You own every subagent's work. Review the diff and write your own summary. A second opinion is the same brief on another vendor's model.

**Fresh subagents by default.** Give a fix round, a follow-up, a retry, or the next queue item to a fresh subagent with the original brief, every later directive, and the prior agent's report and branch. Resume an existing subagent only when the work needs state that lives in it and is costly to move: its checkout, its uncommitted changes, or a process it still runs.

## Writing the reply

Write short declarative sentences with no long dash and no colon as a connector. Lead with what changes for the user. Give each claim its evidence or a label (measured, inferred, or guess). Never hand the human a check you could run.

## Playbooks

Match the task to a playbook and open its steps at `playbooks/<title>.md`, with the title in kebab case. Track todos, and copy the playbook's steps in first. Large, cross-cutting, or unattended work, or a task no playbook fits, routes to the **figure-it-out** skill.

Investigation, Bug fix, Perf issue, Hillclimb, Runtime forensics, Trace forensics, Feature, Refactoring, Prototype, Designing UI, Motion audit, Stress test UI, Visual parity, Council, Authoring a skill, Eval, Babysit, Modernize, Shipping, Autonomous run, Autopilot-full, Autopilot-stack, Session pickup, Pause safely, Multi-phase plan, Worktree cleanup, Opening a PR.
