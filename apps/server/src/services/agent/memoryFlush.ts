export const FLUSH_NO_REPLY = "NO_REPLY";

/** The silent turn a Bot gets just before its context resets. Nobody reads its reply. */
export const buildMemoryFlushPrompt = (reason: "manual" | "budget"): string =>
  [
    "<scuttle_memory_flush>",
    reason === "budget"
      ? "Your context window is nearly full. Scuttle will reset it right after this turn and hand you a summary."
      : "The user asked to compact this conversation. Scuttle will reset your context right after this turn and hand you a summary.",
    "This is your one chance to keep what the summary might lose. The user does not see this turn.",
    "1. Save durable decisions, conventions, and lessons that are not saved yet with scuttle_memory_save. When a memory replaces outdated ones, pass their ids in `supersedes`. Do not save the current checkout branch or other state that changes; Scuttle shows the live branch every turn.",
    "2. Update your working notes with scuttle_scratchpad_write: the current goal, what is in flight, exact file paths, blockers, and next steps.",
    "Do not start new work, run commands, edit files, or message anyone.",
    `When you are done, or if nothing needs saving, reply with exactly ${FLUSH_NO_REPLY}.`,
    "</scuttle_memory_flush>",
  ].join("\n");
