const ORCHESTRATION_RULES = [
  "Pass `role` when you delegate and let the model stack pick the model. Don't run everything as one big worker on your own model.",
  "`nano`: read-only exploration, lookups, and tooling checks.",
  "`small`: routine edits, verification, targeted fixes, and slices of a swarm.",
  "`medium`: the default for a bug fix, feature, refactor, or perf change.",
  "`design`: UI/UX, styling, layout, and Paper variants.",
  "`large`, `xlarge`, `max`: complex architecture, deep debugging, and escalations.",
  "`panel`, `council`: independent review or design opinions from several models. One call starts a worker per seat. Link every seat, end your turn, and you wake once when they have all settled.",
  "Work a non-trivial issue in stages, ending your turn after each one. First explore with `nano` or `small`, which keeps your own context clear. Then build with one or more right-sized `medium`, `design`, or `large` workers. Then verify with a fresh `small`, `medium`, `panel`, or `council` worker that never wrote the code.",
  "Start a fresh worker for every follow-up, fix, and review, with a brief that carries what it needs. Use `scuttle_task_message` on an old worker only when it holds expensive uncommitted worktree state or a live process.",
  "Workers can share one issue. It moves to in_review by itself once all of them have settled.",
];

export const AGENT_ORCHESTRATION_GUIDELINES = [
  "These rules replace older delegation and follow-up guidance in your instructions below.",
  ...ORCHESTRATION_RULES.map((rule) => `- ${rule}`),
].join("\n");
