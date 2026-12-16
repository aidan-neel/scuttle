import {
  createScuttleApiClient,
  createScuttleEnvironmentApi,
  type WorkspaceTarget,
} from "@scuttle/client-runtime";
import type { EnvironmentId, MoveEnvironmentInput } from "@scuttle/contracts";
import { LOCAL, targetBaseUrl } from "@/lib/workspaceScope.ts";
import type { MoveSubject } from "./MoveEnvironmentDialog.tsx";

export const getEnvironmentApi = async (source: WorkspaceTarget = LOCAL) =>
  createScuttleEnvironmentApi(await targetBaseUrl(source));

export const moveSubject = async (
  source: WorkspaceTarget,
  subject: MoveSubject,
  input: MoveEnvironmentInput,
) => {
  const api = await getEnvironmentApi(source);
  return subject.kind === "bot"
    ? api.moveAgent(subject.agent.id, input)
    : api.moveThread(subject.thread.id, input);
};

export const targetProjects = async (environmentId: EnvironmentId | null) => {
  const base = await targetBaseUrl(environmentId ? { kind: "remote", environmentId } : LOCAL);
  const { projects } = await createScuttleApiClient(base).getWorkspace();
  return projects.filter((project) => !project.environment && !project.isScratch);
};
