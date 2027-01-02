import type { ProviderKind } from "@scuttle/contracts";
import { useState } from "react";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { driveApi } from "../api.ts";
import type { DrivePaneData } from "../settings/index.ts";
import {
  type DriveRef,
  useDriveEntries,
  useDriveFile,
  useDriveMutation,
  useDriveRevisions,
} from "../workApi.ts";
import type { PaneLoad } from "../workspace/PaneNotice.tsx";

const INSTRUCTIONS = "AGENTS.md";
/** The files the server adds to a turn's instructions. */
const TURN_FILES: Partial<Record<DriveRef["scope"], ReadonlyArray<string>>> = {
  global: [INSTRUCTIONS],
  project: [INSTRUCTIONS],
  captain: [INSTRUCTIONS, "NOTES.md", "CREW.md"],
};
const NO_READERS: ReadonlyArray<ProviderKind> = [];

/** Everything `DrivePane` needs for one Drive. Key the caller by Drive so paths don't carry over. */
export function useDrivePane(
  drive: DriveRef | null,
  initialPath: string | null = null,
): PaneLoad<DrivePaneData> {
  const entries = useDriveEntries(drive);
  const target = useWorkspaceTarget();
  const mutate = useDriveMutation(drive);
  const providers = useWorkspaceSelector((state) => state.providers);
  const [picked, setPicked] = useState(initialPath);

  const files = entries.kind === "ready" ? entries.value.filter(({ kind }) => kind === "file") : [];
  const path = (
    files.find((file) => file.path === picked) ??
    files.find((file) => file.path === INSTRUCTIONS) ??
    files[0]
  )?.path;
  const open = useDriveFile(drive, path ?? null);
  const revisions = useDriveRevisions(path === undefined ? null : drive);

  if (drive === null) return { kind: "loading" };
  if (entries.kind !== "ready") return entries;

  const { scope, id } = drive;
  const prefix = scope === "global" ? "global/" : `${scope}s/${id}/`;
  const write = (written: string, content: string) =>
    mutate((api) => api.writeFile(scope, id, { path: written, content }));

  return {
    kind: "ready",
    value: {
      entries: entries.value,
      path: path ?? null,
      file: open.kind === "ready" ? open.value : null,
      onRetryFile: open.kind === "failed" ? open.onRetry : undefined,
      revisions:
        revisions.kind === "ready"
          ? revisions.value.map(({ author: _author, changedPaths, ...revision }) => ({
              ...revision,
              changedPaths: changedPaths.map((path) =>
                path.startsWith(prefix) ? path.slice(prefix.length) : path,
              ),
            }))
          : [],
      readers:
        path !== undefined && TURN_FILES[scope]?.includes(path)
          ? [
              ...new Set(
                providers
                  .filter(({ enabled, status }) => enabled && status === "ready")
                  .map(({ kind }) => kind),
              ),
            ]
          : NO_READERS,
      onPathChange: setPicked,
      onSave: write,
      onAdd: (added) => write(added, ""),
      onRestore: (revisionId, restored) =>
        mutate((api) => api.restoreRevision(scope, id, { revisionId, path: restored })),
      onPreview: async (revisionId, file) =>
        (await (await driveApi(target)).readFileAtRevision(scope, id, revisionId, file)).content,
    },
  };
}
