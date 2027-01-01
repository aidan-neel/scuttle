import type { DriveScope } from "@scuttle/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { DriveWorkspace, GLOBAL_DRIVE } from "@/components/captains/integration/DriveWorkspace.tsx";

interface DriveSearch {
  readonly scope?: Extract<DriveScope, "project" | "captain">;
  readonly id?: string;
  readonly path?: string;
}

export const Route = createFileRoute("/drive")({
  validateSearch: ({ scope, id, path }: Record<string, unknown>): DriveSearch => {
    const open = typeof path === "string" && path.length > 0 ? { path } : {};
    if ((scope !== "project" && scope !== "captain") || typeof id !== "string" || id === "") {
      return open;
    }
    return { scope, id, ...open };
  },
  component: DrivePage,
});

function DrivePage() {
  const navigate = useNavigate();
  const { scope, id, path } = Route.useSearch();
  return (
    <DriveWorkspace
      drive={scope === undefined || id === undefined ? GLOBAL_DRIVE : { scope, id }}
      initialPath={path ?? null}
      onDriveChange={(next) =>
        void navigate({
          to: "/drive",
          search:
            next.scope === "project" || next.scope === "captain"
              ? { scope: next.scope, id: next.id }
              : {},
        })
      }
    />
  );
}
