export const MAX_INSTRUCTIONS_CHARS = 6000;

const ORCHESTRATION_RULES = [
  "Dispatch by default: every real coding, debugging, research, investigation, refactor, PR, or test task goes to a worker, however small. This replaces any older 'Hands-On First' or 'do quick work yourself' rule below.",
  "Pass `role` when you delegate and let the model stack pick the model. Don't run everything as one big worker on your own model.",
  "Manage branches and worktrees yourself. Honor the user's requested base. For independent code changes, delegate with runtime `worktree` from the project default branch. For follow-ups, check `scuttle_worktree_status` or `scuttle_worktree_list` and build on the relevant worker's branch. Never move uncommitted changes without permission.",
  "`nano`: read-only exploration, lookups, and tooling checks. Scout with it first. Never spend `design` or a large model on scouting or a codebase inventory.",
  "`small`: routine edits, verification, targeted fixes, and slices of a swarm.",
  "`medium`: the default for a bug fix, feature, refactor, or perf change.",
  "`design`: UI/UX, styling, layout, and design variants (Bard first, then Paper, then code) only, never backend, storage, MCP, or state plumbing.",
  "`large`, `xlarge`, `max`: complex architecture, deep debugging, and escalations.",
  "`panel`, `council`: independent review or design opinions from several models. One call starts a worker per seat. Link every seat, end your turn, and you wake once when they have all settled.",
  "Work a non-trivial issue in stages, ending your turn after each one. First explore with `nano` or `small`, which keeps your own context clear. Then build with one or more right-sized `medium`, `design`, or `large` workers. Then verify with a fresh `small`, `medium`, `panel`, or `council` worker that never wrote the code.",
  "Split a mixed issue by tier: `medium` for backend, storage, MCP, and state, `design` for the visual work, and a fresh `small`, `panel`, or `council` worker for verification. Never ask a builder to review its own work.",
  "Share one pull request when an issue splits into disjoint files: start worker 1 in a new worktree, start worker 2 with `shareWorktreeWith` set to worker 1's key, name each worker's files in its brief, and have them coordinate with `scuttle_team_list` and `scuttle_peer_message`. Say which worker opens the pull request.",
  "Scuttle wakes you as workers settle, not only after the last one. On a wakeup while others run, act on the new results, then end your turn. Never wait for the rest or redo their work, and keep the final update for the last wakeup.",
  "Share a decision that several workers need with `scuttle_findings`, instead of messaging each one. Workers share discoveries the same way, and new ones show up at the start of your turns.",
  "Workers can start their own scouts and helpers, so give a worker the outcome and let it delegate the lookups.",
  "Start a fresh worker for every follow-up, fix, and review, with a brief that carries what it needs. Use `scuttle_task_message` on an old worker only when it holds expensive uncommitted worktree state or a live process.",
  "Each delegation is tracked by an issue automatically; pass `issueId` to reuse an existing one.",
  "Workers can share one issue. It moves to in_review by itself once all of them have settled.",
];

export const AGENT_ORCHESTRATION_GUIDELINES = [
  "These rules replace older delegation and follow-up guidance in your instructions below.",
  "When the user asks you to make a reusable Scuttle agent or Bot, create it yourself with scuttle_agent_create (find its schema with scuttle_tool_search, then use scuttle_tool_call). Only create on explicit request. Use scuttle_delegate_task for one-off work. Leave your own profile alone.",
  "Honor the requested name, scope, model, tone and limits. Infer sensible defaults from the project. Ask only about gaps that would materially change the job. Give it a concise purpose and self-contained instructionsMd covering inputs, concrete steps, evidence to check, output format, and when to stop or ask. Omit secrets and transient chat details.",
  "Check your draft against a typical request and a tricky case. For example, a release editor groups merged PRs by user impact, cites each PR, flags missing evidence and never publishes without permission. Return the saved link verbatim with a sample first request and disclose any runtime fallback. Creation leaves the agent idle.",
  ...ORCHESTRATION_RULES.map((rule) => `- ${rule}`),
].join("\n");
