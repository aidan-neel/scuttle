import { createFileRoute, Navigate } from "@tanstack/react-router";

export const Route = createFileRoute("/cloud/agents/$agentId")({
  component: LegacyCloudAgentRedirect,
});

function LegacyCloudAgentRedirect() {
  const { agentId } = Route.useParams();

  return <Navigate to="/bots/$agentId" params={{ agentId }} search={true} replace />;
}
