import type { ScuttleApiClient } from "@scuttle/client-runtime";
import type { Project } from "@scuttle/contracts";
import type { WorkspaceStore } from "./workspaceStore.ts";
import type { WorkspaceActions } from "./workspaceTypes.ts";

type ProjectCreation = Pick<WorkspaceActions, "addProject" | "ensureScratchProject">;

/** Runs `create` once per request id at a time, so a double submit never creates two projects. */
const dedupeInFlight = () => {
  const inFlight = new Map<string, Promise<Project>>();
  return (requestId: string, create: () => Promise<Project>): Promise<Project> => {
    const existing = inFlight.get(requestId);
    if (existing !== undefined) return existing;
    const promise = create().finally(() => inFlight.delete(requestId));
    inFlight.set(requestId, promise);
    return promise;
  };
};

export const createProjectActions = (
  getApi: () => ScuttleApiClient,
  store: WorkspaceStore,
): ProjectCreation => {
  const once = dedupeInFlight();
  const upsert = (project: Project) =>
    store.dispatch({ kind: "push", event: { kind: "project.upserted", project } });

  return {
    addProject: (path, environmentId) =>
      once(`add:${environmentId ?? "local"}:${path}`, async () => {
        const project = await getApi().createProject({
          path,
          ...(environmentId === undefined || environmentId === null ? {} : { environmentId }),
        });
        upsert(project);
        store.dispatch({ kind: "selectProject", projectId: project.id });
        return project;
      }),
    ensureScratchProject: (environmentId) =>
      once(`scratch:${environmentId ?? "local"}`, async () => {
        const project = await getApi().ensureScratchProject(
          environmentId === null ? {} : { environmentId },
        );
        upsert(project);
        return project;
      }),
  };
};
