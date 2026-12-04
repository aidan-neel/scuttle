import type { ThreadTurn } from "@scuttle/contracts";

/** A new bot's welcome: no turns yet, or only the system intro that Create Bot starts. */
export const showsWelcomeHalo = (turns: ReadonlyArray<Pick<ThreadTurn, "origin">>): boolean => {
  if (turns.length === 0) return true;

  return turns.length === 1 && turns[0]?.origin === "system";
};
