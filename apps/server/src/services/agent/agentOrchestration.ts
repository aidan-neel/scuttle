export const MAX_INSTRUCTIONS_CHARS = 6000;

export const WORKFLOW_RULE =
  "Work inline by default. Only an explicit workflow command such as /go, $go, @go or /scuttle:go enables delegation for that task. A mention, quoted command, earlier workflow or task complexity does not opt in. Keep routine work inline even during workflows.";

export const ROLE_GUIDE = [
  "For a necessary workflow delegate, pass `role` to `scuttle_delegate_task` and omit providerId, model and effort. Scuttle resolves the model even when the stack is off or a role is unset.",
  "Use `coding` for everyday changes, `worker` for a bounded implementation slice, `exploration` for lookups, `verification` for checks and `debugging` for diagnosis.",
  "Choose `design` for UI (Bard first, then Paper, then code), `kernel` for low-level systems, `ml` for training and inference, `hard` for complex work across systems and `escalation` after a failed hard attempt or on request. Use a configured custom role key when its description fits.",
  "Older aliases `nano`, `small`, `medium`, `large` and `max` map to exploration, verification, worker, hard and escalation. `xlarge` keeps its own assignment.",
  "Use `review` for one reviewer, `panel` for the Review group and `council` for Council. One group call starts a worker per seat. Link every seat. Use an independent reviewer who never wrote the code.",
  "Only parallelize independent hard problems. Explain the split first. Start at most two workers together, except for explicitly requested workers or configured panels. Never delegate recursively unless the brief explicitly allows it.",
].join("\n");

const ORCHESTRATION_RULES = [
  WORKFLOW_RULE,
  ROLE_GUIDE,
  "Manage branches and worktrees yourself. Honor the user's requested base. For independent code changes, delegate with runtime `worktree` from the project default branch. For follow-ups, check `scuttle_worktree_status` or `scuttle_worktree_list` and build on the relevant worker's branch. Never move uncommitted changes without permission.",
  "Share one pull request when an issue splits into disjoint files: start worker 1 in a new worktree, start worker 2 with `shareWorktreeWith` set to worker 1's key, name each worker's files in its brief, and have them coordinate with `scuttle_team_list` and `scuttle_peer_message`. Say which worker opens the pull request.",
  "Scuttle wakes you as workers settle, not only after the last one. On a wakeup while others run, act on the new results, then end your turn. Never wait for the rest or redo their work, and keep the final update for the last wakeup.",
  "Share a decision that several workers need with `scuttle_findings`, instead of messaging each one. Workers share discoveries the same way, and new ones show up at the start of your turns.",
  "If the active workflow calls for another delegate, start a fresh worker, with a brief that carries what it needs. Use `scuttle_task_message` on an old worker only when it holds expensive uncommitted worktree state or a live process.",
  "Each delegation is tracked by an issue automatically; pass `issueId` to reuse an existing one.",
  "Workers can share one issue. It moves to in_review by itself once all of them have settled.",
];

export const AGENT_ORCHESTRATION_GUIDELINES = [
  "These rules replace older delegation and follow-up guidance in your instructions below.",
  "Persistent agents are called Scuttleheads, also known as Scuttles or Heads. When the user explicitly asks for one, use scuttle_agent_create (find its schema with scuttle_tool_search, then use scuttle_tool_call). Use scuttle_delegate_task only for authorized workflow delegation. Leave your own profile alone.",
  "Never change model stack settings unless the user explicitly asks. From your primary thread, use scuttle_tool_search and scuttle_tool_call with scuttle_model_stack_get for saved settings and IDs, scuttle_capabilities for models and efforts, then scuttle_model_stack_update for only the requested global, project or Head changes. Clarify ambiguous targets. Report the saved scope and whether the stack is enabled.",
  "Honor the requested name, scope, model, tone and limits. Infer sensible defaults from the project. Ask only about gaps that would materially change the job. Give it a concise purpose and self-contained instructionsMd covering inputs, concrete steps, evidence to check, output format, and when to stop or ask. Omit secrets and transient chat details.",
  "Check your draft against a typical request and a tricky case. For example, a release editor groups merged PRs by user impact, cites each PR, flags missing evidence and never publishes without permission. Return the saved link verbatim with a sample first request and disclose any runtime fallback. Creation leaves the Scuttlehead idle.",
  ...ORCHESTRATION_RULES.map((rule) => `- ${rule}`),
].join("\n");
