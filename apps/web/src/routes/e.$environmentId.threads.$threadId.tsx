import { createFileRoute } from "@tanstack/react-router";
import { ThreadPage } from "@/components/thread/ThreadPage.tsx";
import { parseTurnSearch } from "@/components/thread/turnSearch.ts";
import { RoutePendingSkeleton } from "@/components/ui/SkeletonSamples.tsx";

export const Route = createFileRoute("/e/$environmentId/threads/$threadId")({
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: RoutePendingSkeleton,
  validateSearch: parseTurnSearch,
  component: ThreadRoute,
});

function ThreadRoute() {
  return <ThreadPage threadId={Route.useParams().threadId} search={Route.useSearch()} />;
}
