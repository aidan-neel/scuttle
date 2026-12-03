import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/agents/$agentId")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/bots/$agentId", params, search: true, hash: true, replace: true });
  },
});
