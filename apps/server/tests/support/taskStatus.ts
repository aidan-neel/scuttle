import * as Effect from "effect/Effect";
import type { McpSessionContext } from "../../src/mcp/McpSessionRegistry.ts";
import type { ScuttleMcpDeps } from "../../src/mcp/ScuttleMcpServer.ts";

export const waitForTaskStatus = (
  deps: Pick<ScuttleMcpDeps, "getTaskStatus">,
  ctx: McpSessionContext,
  delegationId: string,
  statuses: ReadonlyArray<string> = ["completed", "failed", "canceled"],
  timeoutMs = 10_000,
) =>
  Effect.promise(async () => {
    for (let end = Date.now() + timeoutMs; Date.now() < end; await Bun.sleep(10)) {
      const task = await deps.getTaskStatus(ctx, { delegationId });
      if (statuses.includes(task.status)) return task;
    }
    throw new Error(`Delegation ${delegationId} never reached ${statuses.join(" or ")}.`);
  });
