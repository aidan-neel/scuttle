import type { EnvironmentStatus } from "@scuttle/contracts";
import { cn } from "@/lib/utils";

export function EnvironmentStatusDot({
  status,
  className,
}: {
  readonly status: EnvironmentStatus;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        status === "online" ? "bg-success" : "bg-fg-faint",
        className,
      )}
    />
  );
}
