import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import type { AgentDelegation } from "@scuttle/contracts";
import { AvatarStack } from "@/components/thread/crew/AvatarStack.tsx";
import { delegationFace, workerName } from "@/components/thread/crew/useCrew.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { setCrewRailOpen } from "@/lib/crewRail.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

export function CrewHandoffLine({
  delegations,
}: {
  readonly delegations: ReadonlyArray<AgentDelegation>;
}) {
  const agents = useWorkspaceSelector((s) => s.agents);
  if (delegations.length === 0) return null;

  const botFor = (delegation: AgentDelegation) =>
    agents.find((agent) => agent.primaryThreadId === delegation.childThreadId);
  const faces = delegations.map((delegation) => ({
    id: delegation.id,
    ...delegationFace(delegation, botFor(delegation)),
  }));
  const first = delegations[0];
  const target =
    delegations.length === 1 && first !== undefined
      ? workerName(first, botFor(first))
      : `${delegations.length} workers`;

  return (
    <div data-crew-handoff="" className="flex justify-center">
      <button
        type="button"
        onClick={() => setCrewRailOpen(true)}
        className="flex h-7 max-w-full cursor-pointer items-center gap-2 rounded-chip px-1.5 text-label text-fg-secondary outline-none transition-colors duration-(--dur-hover) hover:text-fg focus-visible:shadow-focus"
      >
        <AvatarStack faces={faces} />
        <span className="min-w-0 truncate">
          Handed off to <span className="font-medium text-fg">{target}</span>
        </span>
        <Icon icon={ChevronRightIcon} className="size-3.5 shrink-0 text-fg-muted" />
      </button>
    </div>
  );
}
