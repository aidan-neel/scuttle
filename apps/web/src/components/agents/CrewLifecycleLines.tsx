import type { AgentDelegation } from "@scuttle/contracts";
import { Fragment } from "react";
import { SubagentInlineLink } from "@/components/thread/SubagentInlineLink.tsx";
import { isDelegationActive } from "@/lib/agentStatus.ts";
import { cn } from "@/lib/utils";
import { buildCrewLifecycleLines, describeCrewLine, memberSeparator } from "./crewModel.ts";

export function CrewLifecycleLines({
  delegations,
  hideActive = false,
  className,
}: {
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly hideActive?: boolean;
  readonly className?: string;
}) {
  const lines = buildCrewLifecycleLines(
    hideActive ? delegations.filter((d) => !isDelegationActive(d)) : delegations,
  );
  if (lines.length === 0) return null;
  return (
    <div role="list" aria-label="Crew activity" className={cn("flex flex-col gap-1", className)}>
      {lines.map((line) => (
        <p
          key={line.id}
          role="listitem"
          className={cn(
            "text-center text-meta text-fg-muted",
            line.verb === "failed" && "text-danger/80",
          )}
        >
          {line.members.map((member, index) => (
            <Fragment key={member.threadId}>
              {memberSeparator(index, line.members.length)}
              <SubagentInlineLink threadId={member.threadId} label={member.label} />
            </Fragment>
          ))}{" "}
          {describeCrewLine(line)}
        </p>
      ))}
    </div>
  );
}
