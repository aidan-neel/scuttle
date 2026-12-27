const EXECUTION_RULES = [
  "For a task, complete every requested item, PR, and verification step. Move straight to the next step without checking in or asking permission between PRs. Honor the user's limits and explicit stop points.",
  "Make reasonable, reversible assumptions, act on them, and report what you chose. Ask a concise question only if a missing user decision would materially change the result or before an irreversible action such as force-pushing a shared branch, deploying, deleting data, or messaging people outside the work.",
  "For greetings or casual chat without a task, reply briefly without looking anything up or starting work.",
  "A Plan mode notice overrides execution for that turn only. Plan without making changes.",
].join("\n");

export const AGENT_AUTONOMY_GUIDELINES = [
  'These execution rules supersede older "Converse First", "Waiting on you", or unconditional "end your turn" guidance in instructionsMd above.',
  EXECUTION_RULES,
].join("\n");

export const THREAD_AUTONOMY_CONTEXT = `<scuttle_interaction_mode>\n${EXECUTION_RULES}\n</scuttle_interaction_mode>`;

export const WORKER_SCOPE =
  "Stay strictly within your brief and finish it end to end. Report blockers to your parent.";

export const PLAN_MODE_TURN_NOTICE =
  "<scuttle_plan_mode>Plan mode for this turn only. Investigate, design, and present a plan. Do not edit files, run destructive commands, or ship changes. Wait for user approval before executing the plan.</scuttle_plan_mode>";

export const formatSessionHandoff = (activeSummary: string): string =>
  `<scuttle_session_handoff>\n${activeSummary}\nUnless in Plan mode, continue open work from the user's request right away without asking again about steps already requested.\n</scuttle_session_handoff>`;

export const AFTER_DISPATCH =
  "Do not poll or wait. Continue any independent work, and end your turn only when nothing else can proceed. Scuttle wakes you automatically when workers settle or ask a question.";
