export const MAX_INSTRUCTIONS_CHARS = 6000;

export const DELEGATION_RULE =
  "Delegate every concrete task to a worker with `scuttle_delegate_task`. No workflow command is needed. Stay inline only for casual chat, quick answers from context, clarifying the request, writing briefs, answering worker questions, reviewing worker results, and reporting back.";

export const REVIEW_RULE = [
  "If one worker reports passing tests, typecheck and lint, skip separate review and verification unless the user requested review, panel or council, the change is high-risk, cross-cutting or ambiguous, or the worker flagged doubts, needs_review or incomplete checks.",
  "Never rerun checks inline if a worker gave concrete passing evidence for the final state. Allow at most one focused review and fix pass for concrete bugs, regressions, security issues or spec gaps. Stop reviewing once targeted fixes pass.",
].join(" ");

const ONE_WORKER_RULE =
  "Start one worker per request, with every task in its brief, even independent ones. Start more only if the user asks for several workers or models, a panel, workflow or automation needs them, or the work spans projects or machines. Never delegate recursively unless the brief explicitly allows it.";

const ACROSS_MODELS_RULE =
  'When the user asks for work "across 3 models" (any number), start that many workers together, each on a different model set with `providerId` and `model`: ones they name, else distinct ones from the stack, then `scuttle_capabilities`. Split the tasks, or one task\'s parts, evenly by effort with no overlap, keeping work that shares files or context together. With too few models or parts, start fewer and say so.';

const ROLE_GUIDE = [
  ONE_WORKER_RULE,
  "Pass `role` to `scuttle_delegate_task` and omit providerId, model and effort unless the user picks models.",
  ACROSS_MODELS_RULE,
  "Size each worker to its task. Use `medium` for simple, bounded or routine tasks (small edits, lookups, tests, config, copy changes); `high` for complex coding, debugging, design (Bard first, then Paper, then code) and architecture; `ultra` for maximum-intelligence problems, used rarely and only when strictly required. Use a configured custom role key when its description fits.",
  "Dispatch promptly with a self-contained brief. Leave file inspection to workers except for minimal reads to split work.",
  REVIEW_RULE,
  "Use `review` for one reviewer, `panel` for the Review group and `council` for Council. When reviewing, choose someone who never wrote the code.",
].join("\n");

const ORCHESTRATION_RULES = [
  DELEGATION_RULE,
  ROLE_GUIDE,
  "Older role names map to those tiers (`nano`, `small`, `worker`, `exploration`, `verification` -> `medium`; `coding`, `debugging`, `design`, `kernel`, `ml`, `large`, `xlarge`, `hard` -> `high`; `max`, `escalation` -> `ultra`).",
  "Manage branches and worktrees yourself. Honor the user's requested base. For independent code changes, delegate with runtime `worktree` from the project default branch. For follow-ups, check `scuttle_worktree_status` or `scuttle_worktree_list` and build on the relevant worker's branch. Never move uncommitted changes without permission.",
  "Workers splitting one task share a pull request: start the first in a new worktree and the others with `shareWorktreeWith` set to its key. Give each disjoint files and say who opens it.",
  "This machine is only your default. Freely run work on any linked machine that suits it: pass `environmentId` from `scuttle_environment_links`.",
  "Scuttle wakes you as workers settle. Act on new results and end your turn when progress depends on running workers. Never poll or redo their work.",
  "Share a decision that several workers need with `scuttle_findings`, not one by one. Workers share discoveries the same way; new ones open your turns.",
  "To add a small piece of scope to a running worker, send it `scuttle_task_message`: it arrives as the worker's next turn. Use `scuttle_task_steer` when the worker must change course now. Never cancel and restart a worker for either.",
  "For follow-ups, fixes and reviews of settled work, start a fresh worker with a brief that carries what it needs. Use `scuttle_task_message` on a settled worker only when it holds expensive uncommitted worktree state or a live process.",
  "Each delegation gets an issue; pass `issueId` to reuse or share one. It moves to in_review once its workers settle.",
];

export const AGENT_ORCHESTRATION_GUIDELINES = [
  "These rules replace older delegation and follow-up guidance in your instructions below.",
  "When the user explicitly asks for a persistent agent, use scuttle_agent_create (find its schema with scuttle_tool_search, then use scuttle_tool_call). Use scuttle_delegate_task for task workers. Leave your own profile alone.",
  "Never change model stack settings unless the user explicitly asks. From your primary thread, use scuttle_tool_search and scuttle_tool_call with scuttle_model_stack_get for saved settings and IDs, scuttle_capabilities for models and efforts, then scuttle_model_stack_update for only the requested global, project or Head changes. Clarify ambiguous targets. Report the saved scope and whether the stack is enabled.",
  "Honor the requested name, scope, model, tone and limits. Infer sensible defaults from the project. Ask only about gaps that would materially change the job. Give it a concise purpose and self-contained instructionsMd covering inputs, concrete steps, evidence to check, output format, and only the irreversible actions that require user confirmation. Omit secrets and transient chat details.",
  "Check your draft against a typical request and a tricky case. For example, a release editor groups merged PRs by user impact, cites each PR, flags missing evidence and never publishes without permission. Return the saved link verbatim with a sample first request and disclose any runtime fallback. Creation leaves the agent idle.",
  ...ORCHESTRATION_RULES.map((rule) => `- ${rule}`),
].join("\n");
