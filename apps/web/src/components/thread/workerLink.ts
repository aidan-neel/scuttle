import type { AgentDelegation } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import type { MouseEvent } from "react";
import { threadLocation, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { threadHref } from "./entityLinks.ts";

interface WorkerAddress {
  readonly threadId: string;
  readonly environmentId?: string | undefined;
  readonly remote?: AgentDelegation["remote"];
}

/** Anchor props that open a worker's thread, on the machine that runs it. */
export function useWorkerLink({ threadId, environmentId, remote }: WorkerAddress) {
  const navigate = useNavigate();
  const target = useWorkspaceTarget();
  const current = target.kind === "remote" ? target.environmentId : undefined;
  const elsewhere = environmentId === undefined ? remote : undefined;
  const destination = {
    threadId: elsewhere?.threadId ?? threadId,
    environmentId: environmentId ?? elsewhere?.environment.id ?? current,
  };

  return {
    foreign: environmentId !== undefined && environmentId !== current,
    href: threadHref(destination),
    open: (event: MouseEvent) => {
      event.preventDefault();
      void navigate(threadLocation(destination.threadId));
    },
  };
}
