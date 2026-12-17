import { createFileRoute, Navigate } from "@tanstack/react-router";

export const Route = createFileRoute("/e/$environmentId/")({
  component: () => <Navigate to="/" replace />,
});
