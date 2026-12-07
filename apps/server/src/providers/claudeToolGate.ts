import type { HarnessTurnInput } from "./types.ts";

const DISALLOWED_TOOLS_FLAGS: ReadonlySet<string> = new Set([
  "--disallowedTools",
  "--disallowed-tools",
]);

/**
 * Claude built-ins that duplicate a tool Scuttle's MCP server already lists for the session.
 * Plan mode keeps Claude's own question tool, because Scuttle MCP tools ask for approval there.
 */
export const claudeDuplicateBuiltIns = (
  input: Pick<HarnessTurnInput, "mcpServer" | "interactionMode">,
): ReadonlyArray<string> =>
  input.mcpServer?.offersAskUser === true && input.interactionMode !== "plan"
    ? ["AskUserQuestion"]
    : [];

/**
 * Folds every `--disallowedTools` value in `launchArgs` and `extra` into one trailing flag, so the
 * user's own denials survive. The flag is variadic, so it goes last where it cannot swallow others.
 */
export const mergeDisallowedTools = (
  launchArgs: ReadonlyArray<string>,
  extra: ReadonlyArray<string>,
): string[] => {
  if (extra.length === 0) return [...launchArgs];

  const rest: string[] = [];
  const denied: string[] = [];
  let collecting = false;
  for (const arg of launchArgs) {
    const eq = arg.indexOf("=");
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    if (DISALLOWED_TOOLS_FLAGS.has(flag)) {
      collecting = eq === -1;
      if (eq !== -1) denied.push(arg.slice(eq + 1));
      continue;
    }

    if (collecting && !arg.startsWith("-")) {
      denied.push(arg);
      continue;
    }

    collecting = false;
    rest.push(arg);
  }

  return [...rest, "--disallowedTools", ...new Set([...denied, ...extra])];
};
