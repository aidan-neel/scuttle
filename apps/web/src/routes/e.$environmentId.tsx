import { createFileRoute, Navigate, useParams } from "@tanstack/react-router";

export const Route = createFileRoute("/e/$environmentId")({ component: LegacyEnvironmentRedirect });

function LegacyEnvironmentRedirect() {
  const { threadId } = useParams({ strict: false });
  if (threadId !== undefined) {
    return <Navigate to="/threads/$threadId" params={{ threadId }} search={true} replace />;
  }

  return <Navigate to="/" replace />;
}
