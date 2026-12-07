import { Globe as GlobeIcon } from "@mynaui/icons-react";
import type { EnvironmentBinding } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";

/** Shows which linked machine a thread runs on; nothing for This machine. */
export function EnvironmentBadge({
  environment,
}: {
  readonly environment: EnvironmentBinding | undefined;
}) {
  if (environment === undefined) return null;

  return (
    <span
      data-environment-badge=""
      title={`Runs on ${environment.name}`}
      className="mr-1 inline-flex h-6 max-w-40 shrink-0 items-center gap-1.5 rounded-full bg-fg/6 pr-2.5 pl-2 text-meta text-fg-secondary"
    >
      <Icon icon={GlobeIcon} className="size-3.5 shrink-0 text-fg-muted" />
      <span className="sr-only">Runs on </span>
      <span className="truncate">{environment.name}</span>
    </span>
  );
}
