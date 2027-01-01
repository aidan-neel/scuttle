import { IdleHostConversation } from "@/components/environment/IdleHostConversation.tsx";
import { OfflineConversation } from "@/components/environment/OfflineConversation.tsx";
import {
  hasPendingComposerHandoff,
  isNewThreadArrival,
} from "@/components/thread/composerHandoff.ts";
import { usePendingThread } from "@/components/thread/pendingThread.ts";
import { ConnectingConversation } from "@/components/thread/ConnectingConversation.tsx";
import { useFleet } from "@/lib/fleet.tsx";
import { useResolvedThread } from "@/lib/useFleetThreads.ts";
import { WorkspaceBoundary } from "@/lib/workspace.tsx";
import { createFileRoute } from "@tanstack/react-router";
import { ThreadPage } from "@/components/thread/ThreadPage.tsx";
import { parseTurnSearch } from "@/components/thread/turnSearch.ts";
import { RoutePendingSkeleton } from "@/components/ui/SkeletonSamples.tsx";

function ThreadRoutePending() {
  return hasPendingComposerHandoff() ? null : <RoutePendingSkeleton />;
}

export const Route = createFileRoute("/threads/$threadId")({
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: ThreadRoutePending,
  validateSearch: parseTurnSearch,
  component: ThreadRoute,
});

function ThreadRoute() {
  const { threadId } = Route.useParams();
  const search = Route.useSearch();
  const pending = usePendingThread(threadId);
  const resolved = useResolvedThread(threadId);
  const { loading } = useFleet();

  if (pending !== null) return <ThreadPage threadId={threadId} search={search} />;

  if (resolved.kind === "loading") {
    return isNewThreadArrival(threadId) ? null : <RoutePendingSkeleton />;
  }
  if (resolved.kind === "connecting" || (resolved.kind === "offline" && loading)) {
    return (
      <ConnectingConversation
        id={threadId}
        title={resolved.cloudThread?.title}
        hostName={resolved.hostName}
      />
    );
  }
  if (resolved.kind === "idle") {
    return <IdleHostConversation host={resolved.environment} />;
  }
  if (resolved.kind === "offline") {
    return (
      <OfflineConversation
        subject={{ kind: "thread", thread: resolved.cloudThread }}
        hostName={resolved.hostName}
      />
    );
  }

  const page = <ThreadPage threadId={threadId} search={search} />;
  if (resolved.kind === "live" && resolved.location === "remote") {
    return (
      <WorkspaceBoundary key={resolved.environment?.id} controller={resolved.controller}>
        {page}
      </WorkspaceBoundary>
    );
  }

  return page;
}
