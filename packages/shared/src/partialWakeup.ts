export const PARTIAL_WAKEUP_PROMPT = [
  "Scuttle woke you: a worker you delegated has settled while others still run. Review the new results in the Scuttle delta. Call scuttle_thread_read with compact: true only if a summary lacks needed detail.",
  "Act on what these results unblock and continue any independent work from the user's request. Share findings with scuttle_findings as needed.",
  "End your turn only when progress depends on running workers. Scuttle wakes you as they settle. Never wait, poll, repeat their work, or send a premature check-in.",
].join("\n");

// Turns persisted before an upgrade are identified by their exact prompt.
export const LEGACY_REVIEW_LINE =
  "Review them now. Call scuttle_thread_read with compact: true only when a summary leaves out something you need.";

const LEGACY_PARTIAL_WAKEUP_PROMPT = [
  "Scuttle woke you: a worker you delegated has settled while others still run. The new results are in the Scuttle delta for this turn.",
  LEGACY_REVIEW_LINE,
  "Act only on what these results let you do now: start the worker they unblock, message or cancel a running one, or share a finding with scuttle_findings. Then end your turn. Scuttle wakes you again as the others settle, so never wait for them or repeat their work.",
  "If nothing can move yet, end your turn with one short line. Keep the final update for when the last worker settles.",
].join("\n");

const PARTIAL_WAKEUP_PROMPTS = new Set([PARTIAL_WAKEUP_PROMPT, LEGACY_PARTIAL_WAKEUP_PROMPT]);

/** Whether a turn only reports one worker while others still run, so it may owe the user nothing. */
export const isPartialWakeup = (origin: string | undefined, prompt: string): boolean =>
  origin === "system" && PARTIAL_WAKEUP_PROMPTS.has(prompt);

export const PR_WATCH_OPENING = "[PR Watch Update]";

const WAKEUP_OPENINGS = ["Scuttle woke you:", PR_WATCH_OPENING];

/** Whether Scuttle started a turn with news of ongoing work, which the user may not need to hear. */
export const isWakeup = (origin: string | undefined, prompt: string): boolean =>
  origin === "system" && WAKEUP_OPENINGS.some((opening) => prompt.startsWith(opening));
