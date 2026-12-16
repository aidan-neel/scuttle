import { createFileRoute, Outlet, useParams } from "@tanstack/react-router";
import { useWorkspaceHeaderSlot } from "@/components/shell/WorkspaceHeaderContext.tsx";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { RemoteThreadNotice } from "@/components/environment/RemoteThreadNotice.tsx";
import { UnavailablePage } from "@/components/shell/UnavailablePage.tsx";
import { RoutePendingSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { isReachable, useFleet, useRemoteWorkspace } from "@/lib/fleet.tsx";
import { WorkspaceBoundary, useWorkspaceSelector } from "@/lib/workspace.tsx";

export const Route = createFileRoute("/e/$environmentId")({ component: RemoteRoute });

function RemoteRoute() {
  const { environmentId } = Route.useParams();
  const { threadId } = useParams({ strict: false });
  const { current, loading, error } = useFleet();
  const controller = useRemoteWorkspace(environmentId);
  const pointer = useWorkspaceSelector((s) =>
    threadId === undefined
      ? undefined
      : s.threads.find((t) => t.environment?.id === environmentId && t.remoteThreadId === threadId),
  );
  if (loading) return <RoutePendingSkeleton />;
  if (!current)
    return (
      <UnavailablePage
        message={error ?? "This machine isn’t linked. Check your linked machines in Settings."}
      />
    );
  if (!controller || !isReachable(current)) {
    if (pointer)
      return (
        <div className="m-auto max-w-full p-4">
          <RemoteThreadNotice subject={{ kind: "thread", thread: pointer }} />
        </div>
      );
    return (
      <UnavailablePage
        message={`${current.environment.name} is offline. Try again when it reconnects.`}
      />
    );
  }

  return (
    <WorkspaceBoundary key={environmentId} controller={controller}>
      <RemoteContent />
    </WorkspaceBoundary>
  );
}

function RemoteContent() {
  const { setSlot } = useWorkspaceHeaderSlot();
  const { threadId } = useParams({ strict: false });
  const { current } = useFleet();
  const title = useWorkspaceSelector((s) => s.threads.find((t) => t.id === threadId)?.title);
  const loading = useWorkspaceSelector((s) => s.loading);
  const error = useWorkspaceSelector((s) => s.error);
  if (loading) return <RoutePendingSkeleton />;
  if (error) return <UnavailablePage message="Couldn’t reach this machine. Retrying…" />;
  return (
    <>
      {threadId && (
        <header className="desktop-drag flex h-11 shrink-0 items-center gap-2 border-b border-edge pr-[calc(0.5rem+var(--desktop-controls-inset))] pl-2">
          <ExpandSidebarButton />
          <span className="min-w-0 flex-1 truncate text-label text-fg-secondary">
            {current?.environment.name} · {title}
          </span>
          <div className="flex items-center gap-1" ref={setSlot} />
        </header>
      )}
      <Outlet />
    </>
  );
}
