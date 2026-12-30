import { runCliProbe } from "./adapterSupport.ts";

const HIDE_TIMEOUT_MS = 10_000;
const hiddenSessionIds = new Set<string>();

/**
 * Archives the session, which keeps it out of OpenCode's own app and terminal lists. Prompting and
 * resuming an archived session work as usual. ACP cannot archive, so this goes through the CLI.
 */
export const hideOpenCodeSession = async (
  executable: string,
  env: Record<string, string>,
  sessionId: string,
) => {
  if (hiddenSessionIds.has(sessionId)) return;
  const { ok } = await runCliProbe(
    executable,
    [
      "api",
      "--standalone",
      "PATCH",
      `/api/session/${encodeURIComponent(sessionId)}`,
      "--data",
      JSON.stringify({ archived: true }),
    ],
    env,
    HIDE_TIMEOUT_MS,
  );
  if (ok) hiddenSessionIds.add(sessionId);
};
