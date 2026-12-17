import { createFileRoute, Navigate } from "@tanstack/react-router";
import { parseTurnSearch } from "@/components/thread/turnSearch.ts";

export const Route = createFileRoute("/e/$environmentId/threads/$threadId")({
  validateSearch: parseTurnSearch,
  component: LegacyEnvironmentThreadRedirect,
});

function LegacyEnvironmentThreadRedirect() {
  const { threadId } = Route.useParams();

  return <Navigate to="/threads/$threadId" params={{ threadId }} search={true} replace />;
}
