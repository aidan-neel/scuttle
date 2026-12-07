import type { Database } from "bun:sqlite";
import type { McpSessionContext } from "./McpSessionRegistry.ts";

type ExtensionDispatch = (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
) => Promise<unknown>;

export type McpExtension = readonly [ReadonlyArray<string>, ExtensionDispatch];

export const readRunningTurn = (db: Database, threadId: string) =>
  db
    .query<{ id: string }, [string]>(
      "SELECT id FROM turns WHERE thread_id = ? AND status = 'running' ORDER BY seq DESC LIMIT 1",
    )
    .get(threadId);
