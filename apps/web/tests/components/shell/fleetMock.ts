import type { UnifiedAgentRow, UnifiedThreadRow } from "../../../src/lib/useFleetThreads.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createWorkspaceController } from "../../../src/lib/workspaceController.ts";

const controller = createWorkspaceController({ kind: "local" });

export const localThreadRows = (state: WorkspaceState): ReadonlyArray<UnifiedThreadRow> =>
  state.threads
    .filter((thread) => thread.settledAt === undefined && !state.agentThreadIds.has(thread.id))
    .map((thread) => ({
      kind: "live" as const,
      location: "local" as const,
      thread,
      controller,
      environment: null,
      hostName: null,
      online: true as const,
    }));

export const localAgentRows = (state: WorkspaceState): ReadonlyArray<UnifiedAgentRow> =>
  state.agents.map((agent) => ({
    kind: "live" as const,
    location: "local" as const,
    agent,
    controller,
    environment: null,
    hostName: null,
    online: true as const,
  }));
