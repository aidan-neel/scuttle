import type { EnvironmentBinding, LinkedEnvironment } from "@scuttle/contracts";
import { environmentPlatform, lastSeenLabel } from "@/components/settings/cloudFormat.ts";
import { EnvironmentStatusDot } from "./EnvironmentStatusDot.tsx";

/** Stands in for the folder browser when the project lives on another machine. */
export function RemoteFolderPanel({
  environment,
  linked,
  invalidPath,
}: {
  readonly environment: EnvironmentBinding;
  readonly linked: LinkedEnvironment | undefined;
  readonly invalidPath: boolean;
}) {
  const online = linked?.status === "online";

  return (
    <div className="flex h-81 shrink-0 flex-col gap-3 border-t border-dialog-line px-3.5 py-4">
      <div className="flex items-center gap-3 rounded-card bg-fg/4 px-3 py-2.5">
        <EnvironmentStatusDot status={linked?.status ?? "offline"} className="size-2" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-body font-medium text-fg">{environment.name}</span>
          <span className="truncate text-meta text-fg-muted">
            {linked === undefined
              ? "Linked machine"
              : `${environmentPlatform(linked)} · ${linked.hostname}`}
          </span>
        </span>
        <span className="shrink-0 text-meta text-fg-muted">
          {online ? "Online" : lastSeenLabel(linked?.lastSeenAt ?? null)}
        </span>
      </div>
      <p className="px-0.5 text-label text-pretty text-fg-muted">
        Scuttle can’t browse {environment.name} from here. Type the absolute path of the repository
        on that machine, such as /home/you/repo or ~/repo.
      </p>
      {invalidPath && (
        <p role="alert" className="px-0.5 text-label text-danger">
          Enter an absolute path that starts with /, ~, or a drive letter.
        </p>
      )}
    </div>
  );
}
