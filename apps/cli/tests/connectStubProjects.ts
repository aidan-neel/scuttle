import { CloudProject, CloudProjectsSnapshot, SyncCloudProjectsRequest } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { decodeBody, jsonError } from "./connectStubHttp.ts";

const encodeSnapshot = Schema.encodeSync(CloudProjectsSnapshot);
const encodeProject = Schema.encodeSync(CloudProject);

const stamp = (project: CloudProject) => Date.parse(project.deletedAt ?? project.updatedAt);

/** The stub's `/v1/projects`: per-account, last write wins, and deletes leave tombstones. */
export const makeStubProjects = () => {
  const byOwner = new Map<string, Map<string, CloudProject>>();
  const projectsOf = (ownerId: string) => {
    const existing = byOwner.get(ownerId);
    if (existing !== undefined) return existing;
    const created = new Map<string, CloudProject>();
    byOwner.set(ownerId, created);
    return created;
  };
  const snapshot = (ownerId: string) =>
    Response.json(
      encodeSnapshot({
        projects: [...projectsOf(ownerId).values()],
        syncedAt: new Date().toISOString(),
      }),
    );

  return async (
    request: Request,
    method: string,
    pathname: string,
    ownerId: string,
  ): Promise<Response | undefined> => {
    const projects = projectsOf(ownerId);
    if (method === "GET" && pathname === "/v1/projects") return snapshot(ownerId);
    if (method === "POST" && pathname === "/v1/projects/sync") {
      const body = await decodeBody(request, SyncCloudProjectsRequest);
      if (body === null) return jsonError("Invalid projects.", 400);
      for (const project of body.projects) {
        const current = projects.get(project.id);
        if (current === undefined || stamp(project) >= stamp(current)) {
          projects.set(project.id, project);
        }
      }
      return snapshot(ownerId);
    }

    const match = /^\/v1\/projects\/([^/]+)$/.exec(pathname);
    const id = match?.[1] === undefined ? undefined : decodeURIComponent(match[1]);
    if (id === undefined) return undefined;
    if (method === "PUT") {
      const project = await decodeBody(request, CloudProject);
      if (project === null || project.id !== id) return jsonError("Invalid project.", 400);
      projects.set(id, project);
      return Response.json(encodeProject(project));
    }
    if (method === "DELETE") {
      const current = projects.get(id);
      if (current === undefined) return jsonError("Project not found.", 404);
      const deletedAt = new Date().toISOString();
      projects.set(id, { ...current, deletedAt, updatedAt: deletedAt });
      return new Response(null, { status: 204 });
    }

    return undefined;
  };
};
