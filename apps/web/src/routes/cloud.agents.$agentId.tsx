import { createFileRoute } from "@tanstack/react-router";
import { CloudConversation } from "@/components/environment/CloudConversation.tsx";

export const Route = createFileRoute("/cloud/agents/$agentId")({ component: CloudAgentPage });

function CloudAgentPage() {
  const { agentId } = Route.useParams();

  return <CloudConversation agentId={agentId} />;
}
