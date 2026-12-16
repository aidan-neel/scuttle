import { createFileRoute } from "@tanstack/react-router";
import { HomePage } from "./index.tsx";

export const Route = createFileRoute("/e/$environmentId/")({ component: HomePage });
