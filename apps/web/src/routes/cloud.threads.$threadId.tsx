import { createFileRoute } from "@tanstack/react-router";
import { CloudConversation } from "@/components/environment/CloudConversation.tsx";

export const Route = createFileRoute("/cloud/threads/$threadId")({ component: CloudThreadPage });

function CloudThreadPage() {
  const { threadId } = Route.useParams();

  return <CloudConversation threadId={threadId} />;
}
