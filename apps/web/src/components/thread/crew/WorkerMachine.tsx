import type { RemoteWorkerRef } from "@scuttle/contracts";

export function WorkerMachine({ remote }: { remote: RemoteWorkerRef | undefined }) {
  if (!remote) return null;

  return (
    <span
      className="inline-flex min-w-0 max-w-32 items-center gap-1 rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-secondary"
      title={remote.environment.name}
    >
      <span className="truncate">{remote.environment.name}</span>
      {remote.sync.kind === "stale" && (
        <span className="text-fg-muted" title={remote.sync.message}>
          Stale
        </span>
      )}
    </span>
  );
}
