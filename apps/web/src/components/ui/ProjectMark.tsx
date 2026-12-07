import { Message as MessageIcon } from "@mynaui/icons-react";
import type { Project } from "@scuttle/contracts";
import { cn } from "@/lib/utils";
import { Icon } from "./Icon.tsx";
import { Identicon } from "./Identicon.tsx";

// Round caps grow each dash by the stroke width, so the gaps must be wider than it.
const DASHED = "[&_path]:[stroke-dasharray:2.5_3.75]";

export function ProjectMark({
  project,
  size = "sm",
  className,
}: {
  readonly project: Pick<Project, "name" | "isScratch">;
  readonly size?: "sm" | "md";
  readonly className?: string;
}) {
  if (!project.isScratch)
    return <Identicon name={project.name} size={size} className={className} />;

  if (size === "md") {
    return (
      <span
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-chip bg-fg/6 text-fg-muted",
          className,
        )}
      >
        <Icon icon={MessageIcon} className={cn("size-4", DASHED)} />
      </span>
    );
  }

  return (
    <Icon icon={MessageIcon} className={cn("size-4 shrink-0 text-fg-muted", DASHED, className)} />
  );
}
