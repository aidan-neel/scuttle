import { createFileRoute, Navigate } from "@tanstack/react-router";

export const Route = createFileRoute("/cloud/threads/$threadId")({
  component: LegacyCloudThreadRedirect,
});

function LegacyCloudThreadRedirect() {
  const { threadId } = Route.useParams();

  return <Navigate to="/threads/$threadId" params={{ threadId }} search={true} replace />;
}
