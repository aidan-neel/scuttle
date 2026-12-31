import { describeApiError, readHandledApprovals, resourceValue } from "@scuttle/client-runtime";
import type { HandledApprovals } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { createResourceCache, useResource } from "@/lib/resourceCache.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { perWorkspace, targetBaseUrl, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { budgetPauses, policyRisk, resumeInput } from "./approvalFacts.ts";
import { InboxSourcesContext } from "./inboxSources.ts";
import { usePendingAsks } from "./usePendingAsks.ts";

const KEY = "handled";
const REFRESH_MS = 60_000;

const handledFor = perWorkspace((target) =>
  createResourceCache<HandledApprovals>({
    fetch: async () => readHandledApprovals(await targetBaseUrl(target)),
    describeError: (error) => describeApiError(error, "Could not load handled requests."),
  }),
);

export function InboxSourcesProvider({ children }: { readonly children: ReactNode }) {
  const { respondApproval } = useWorkspaceActions();
  const asks = usePendingAsks(useWorkspaceSelector((s) => s.threads));
  const handled = resourceValue(
    useResource(handledFor(useWorkspaceTarget()), KEY, { refreshMs: REFRESH_MS }),
  );

  return (
    <InboxSourcesContext
      value={{
        asks,
        budget: {
          pauses: budgetPauses(asks),
          resume: ({ approval }) =>
            respondApproval(approval.threadId, approval.id, resumeInput(approval)),
        },
        handledByRules: handled === undefined || handled.count === 0 ? null : handled,
        riskOf: (approvalId) => policyRisk(asks.get(approvalId)),
      }}
    >
      {children}
    </InboxSourcesContext>
  );
}
