import { Circle as CircleIcon, StopCircle as StopCircleIcon } from "@mynaui/icons-react";
import { type AgentDelegation, isActiveDelegationStatus } from "@scuttle/contracts";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

export function SubagentGlyph({
  status,
  label,
  className,
}: {
  readonly status: AgentDelegation["status"] | undefined;
  readonly label: string;
  readonly className: string;
}) {
  if (status !== undefined && isActiveDelegationStatus(status))
    return <DotSpinner variant="working" label={label} className={className} />;

  if (status === "canceled")
    return <Icon icon={StopCircleIcon} label={label} className={cn(className, "text-fg-faint")} />;

  return <Icon icon={CircleIcon} className={cn(className, "text-fg-muted")} />;
}
