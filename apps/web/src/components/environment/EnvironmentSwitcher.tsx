import { Menu } from "@base-ui/react/menu";
import { ChevronDown, Servers } from "@mynaui/icons-react";
import { useNavigate, Link } from "@tanstack/react-router";
import { Icon } from "@/components/ui/Icon.tsx";
import { MenuPopup, MenuRadioItem } from "@/components/ui/Menu.tsx";
import { SectionHeader } from "@/components/shell/SectionHeader.tsx";
import { triageViewOf } from "@/components/shell/threadTriageView.ts";
import { connectionLabel, isReachable, useFleet } from "@/lib/fleet.tsx";
import { useFleetThreads } from "@/lib/useFleetThreads.ts";
import { homeLocation, threadLocation } from "@/lib/workspaceScope.ts";
import { EnvironmentStatusDot } from "./EnvironmentStatusDot.tsx";
import { CloudThreadRow } from "./FleetRows.tsx";

export function EnvironmentSwitcher() {
  const { machines, all, setAll, current, canFilter } = useFleet();
  const navigate = useNavigate();
  if (!canFilter) return null;
  const selected = all ? "all" : current ? `env:${current.environment.id}` : "local";
  const label = all ? "All" : (current?.environment.name ?? "This machine");

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={`Environment, ${label}`}
        className="flex h-9 w-full shrink-0 items-center gap-2 rounded-row px-2 text-label text-fg-secondary outline-none hover:bg-(--wash) focus-visible:shadow-focus"
      >
        {current && !all ? (
          <EnvironmentStatusDot status={isReachable(current) ? "online" : "offline"} />
        ) : (
          <Icon icon={Servers} className="size-4 text-fg-muted" />
        )}
        <span className="flex-1 truncate text-left">{label}</span>
        {current && !all && (
          <span className="text-meta text-fg-muted">{connectionLabel(current)}</span>
        )}
        <Icon icon={ChevronDown} className="size-4" />
      </Menu.Trigger>
      <MenuPopup label="Environment" className="w-60">
        <Menu.RadioGroup
          value={selected}
          onValueChange={(value: unknown) => {
            if (value === "all") return setAll(true);
            const next = machines.find(({ environment }) => value === `env:${environment.id}`);
            void navigate(homeLocation(next?.environment.id)).then(() => setAll(false));
          }}
        >
          <MenuRadioItem value="all">All</MenuRadioItem>
          <MenuRadioItem value="local">This machine</MenuRadioItem>
          {machines.map((machine) => (
            <MenuRadioItem key={machine.environment.id} value={`env:${machine.environment.id}`}>
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <EnvironmentStatusDot status={isReachable(machine) ? "online" : "offline"} />
                <span className="flex-1 truncate">{machine.environment.name}</span>
                <span className="text-meta text-fg-muted">{connectionLabel(machine)}</span>
              </span>
            </MenuRadioItem>
          ))}
        </Menu.RadioGroup>
      </MenuPopup>
    </Menu.Root>
  );
}

export function FleetThreadList({ onNewThread }: { onNewThread: () => void }) {
  const { rows, loading, failed } = useFleetThreads();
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
        {active.map(({ kind, key, thread, threadId, environment }) =>
          kind === "cloud" ? (
            <CloudThreadRow key={key} thread={thread} />
          ) : (
            <li key={key}>
              <Link
                tabIndex={0}
                {...threadLocation(threadId, environment?.id)}
                className="flex h-9 items-center gap-2 rounded-row px-2 text-label text-fg-secondary outline-none hover:bg-(--wash) focus-visible:shadow-focus aria-[current=page]:bg-fg/7"
              >
                <span className="min-w-0 flex-1 truncate">{thread.title}</span>
                <span className="max-w-24 truncate text-meta text-fg-muted">
                  {environment?.name ?? "This machine"}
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
