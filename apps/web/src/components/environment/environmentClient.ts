import {
  createScuttleApiClient,
  createScuttleEnvironmentApi,
  type WorkspaceTarget,
} from "@scuttle/client-runtime";
import * as Schema from "effect/Schema";
import { fetchDecodedJson } from "@/lib/workspaceLoaders.ts";
import {
  CloudProjectId,
  ResolveProjectResult,
  type ProjectTarget,
  type ProjectCandidate,
  type EnvironmentId,
  type MoveEnvironmentInput,
  type CloudAgent,
  type CloudThread,
  type CloudTurn,
  type Thread,
} from "@scuttle/contracts";
import { LOCAL, targetBaseUrl } from "@/lib/workspaceScope.ts";
import type { LiveMoveSubject } from "./MoveEnvironmentDialog.tsx";

export const getEnvironmentApi = async (source: WorkspaceTarget = LOCAL) =>
  createScuttleEnvironmentApi(await targetBaseUrl(source));

export const moveSubject = async (
  source: WorkspaceTarget,
  subject: LiveMoveSubject,
  input: MoveEnvironmentInput,
) => {
  const api = await getEnvironmentApi(source);
  if (isMovingAfterTurn(subject.thread))
    return api.queueThreadMove(subject.thread.id, {
      targetEnvironmentId: input.targetEnvironmentId,
    });

  return subject.kind === "bot"
    ? api.moveAgent(subject.agent.id, input)
    : api.moveThread(subject.thread.id, input);
};

const targetProjects = async (environmentId: EnvironmentId | null) => {
  const base = await targetBaseUrl(environmentId ? { kind: "remote", environmentId } : LOCAL);
  const { projects } = await createScuttleApiClient(base).getWorkspace();
  return projects.filter(
    (project) => !project.environment && !project.isScratch && !project.folderMissing,
  );
};

export const isMovingAfterTurn = (thread: Thread) =>
  thread.status.kind === "running" || thread.status.kind === "needs-input";

export type FolderProject = Pick<ProjectCandidate, "id" | "path" | "name">;

export interface FolderOptions {
  readonly projects: readonly FolderProject[];
  readonly match: FolderProject | null;
  readonly scratch: boolean;
}

const resolve = (workspace: WorkspaceTarget, target: ProjectTarget, signal: AbortSignal) =>
  fetchDecodedJson(
    () => targetBaseUrl(workspace),
    "/api/projects/resolve",
    Schema.decodeUnknownOption(ResolveProjectResult),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target }),
      signal,
    },
  );

export async function findFolders(
  source: WorkspaceTarget,
  live: LiveMoveSubject | null,
  record: CloudAgent | CloudThread | undefined,
  destination: EnvironmentId | null,
  signal: AbortSignal,
  canReachDestination = true,
): Promise<FolderOptions> {
  let cloudProjectId = record?.cloudProjectId ? CloudProjectId.make(record.cloudProjectId) : null;
  let scratch = !live && record?.projectName === "No project";
  if (live && !cloudProjectId) {
    const origin = await resolve(source, { kind: "id", projectId: live.thread.projectId }, signal);
    if (origin?.kind === "resolved") {
      cloudProjectId = origin.project.cloudProjectId;
      scratch = origin.project.isScratch;
    }
  }

  signal.throwIfAborted();
  if (scratch) return { match: null, projects: [], scratch };
  if (destination !== null && !canReachDestination) return { match: null, projects: [], scratch };

  if (cloudProjectId) {
    const target: WorkspaceTarget =
      destination === null ? LOCAL : { kind: "remote", environmentId: destination };
    const result = await resolve(target, { kind: "git-remote", cloudProjectId }, signal);
    if (result?.kind === "resolved")
      return { match: result.project, projects: [result.project, ...result.alternatives], scratch };
    if (result?.kind === "unresolved") return { match: null, projects: result.projects, scratch };
  }

  signal.throwIfAborted();

  return { match: null, projects: await targetProjects(destination), scratch };
}

export function syncedThrough(record: CloudThread | CloudAgent, turns: readonly CloudTurn[]) {
  const last = turns.reduce<CloudTurn | undefined>(
    (latest, turn) => (!latest || turn.seq > latest.seq ? turn : latest),
    undefined,
  );
  const date = new Date(last?.completedAt ?? record.updatedAt);
  const today = date.toDateString() === new Date().toDateString();

  return date.toLocaleString(undefined, {
    ...(today ? {} : { dateStyle: "medium" }),
    timeStyle: "short",
  });
}
