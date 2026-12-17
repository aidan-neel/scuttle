import { Link } from "@tanstack/react-router";
import { SectionHeader } from "@/components/shell/SectionHeader.tsx";
import { triageViewOf } from "@/components/shell/threadTriageView.ts";
import { useUnifiedThreads } from "@/lib/useFleetThreads.ts";
import { threadLocation } from "@/lib/workspaceScope.ts";
import { CloudThreadRow } from "./FleetRows.tsx";

export function FleetThreadList({ onNewThread }: { onNewThread: () => void }) {
  const { rows, loading, failed } = useUnifiedThreads();
  const active = rows.filter(
    (row) => row.kind === "cloud" || triageViewOf(row.thread) === "active",
  );

  return (
    <section aria-labelledby="threads-heading">
      <SectionHeader
        id="threads-heading"
        title="Threads"
        addLabel="New thread"
        onAdd={onNewThread}
      />
      <ul className="mt-0.5 flex flex-col gap-px">
        {active.map((row) =>
          row.kind === "cloud" ? (
            <CloudThreadRow key={`cloud:${row.thread.id}`} thread={row.thread} />
          ) : (
            <li key={`${row.location}:${row.environment?.id ?? "local"}:${row.thread.id}`}>
              <Link
                tabIndex={0}
                {...threadLocation(row.thread.id)}
                className="flex h-9 items-center gap-2 rounded-row px-2 text-label text-fg-secondary outline-none hover:bg-(--wash) focus-visible:shadow-focus aria-[current=page]:bg-fg/7"
              >
                <span className="min-w-0 flex-1 truncate">{row.thread.title}</span>
                <span className="max-w-24 truncate text-meta text-fg-muted">
                  {row.hostName ?? "This machine"}
                </span>
              </Link>
            </li>
          ),
        )}
      </ul>
      {failed && (
        <p role="status" className="p-2 text-label text-fg-muted">
          Some threads are unavailable. Retrying…
        </p>
      )}
      {!failed && active.length === 0 && (
        <p className="p-2 text-label text-fg-muted">
          {loading ? "Loading threads…" : "No active threads."}
        </p>
      )}
    </section>
  );
}
