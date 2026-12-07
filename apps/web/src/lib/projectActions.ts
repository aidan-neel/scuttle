import type { ScuttleApiClient } from "@scuttle/client-runtime";
import type { Project } from "@scuttle/contracts";
import type { WorkspaceStore } from "./workspaceStore.ts";
import type { WorkspaceActions } from "./workspaceTypes.ts";

type ProjectCreation = Pick<WorkspaceActions, "addProject" | "ensureScratchProject">;

export const createProjectActions = (
  getApi: () => ScuttleApiClient,
  store: WorkspaceStore,
): ProjectCreation => {
  const upsert = (project: Project) =>
    store.dispatch({ kind: "push", event: { kind: "project.upserted", project } });

  return {
    addProject: async (path, environmentId) => {
      const project = await getApi().createProject({
        path,
        ...(environmentId === undefined || environmentId === null ? {} : { environmentId }),
      });
      upsert(project);
      store.dispatch({ kind: "selectProject", projectId: project.id });
      return project;
    },
    ensureScratchProject: async (environmentId) => {
      const project = await getApi().ensureScratchProject(
        environmentId === null ? {} : { environmentId },
      );
      upsert(project);
      return project;
    },
  };
};
