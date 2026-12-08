import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { CloudProject, SyncCloudProjectsRequest } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";
import { type CloudHandler, json, type RecordedCall, standardHandler } from "./cloudHarness.ts";

const decodeProject = Schema.decodeUnknownSync(CloudProject);
const decodeSync = Schema.decodeUnknownSync(SyncCloudProjectsRequest);

const newer = (incoming: CloudProject, current: CloudProject | undefined) => {
  if (current === undefined) return true;
  const stamp = (project: CloudProject) => Date.parse(project.deletedAt ?? project.updatedAt);

  return stamp(incoming) >= stamp(current);
};

/** An in-memory `/v1/projects` like Scuttle Connect's: last write wins and deletes are tombstones. */
export const makeProjectsCloud = () => {
  const projects = new Map<string, CloudProject>();
  const snapshot = () =>
    json({ projects: [...projects.values()], syncedAt: new Date().toISOString() });

  const handler: CloudHandler = (call: RecordedCall) => {
    const { pathname } = new URL(call.url);
    const id = /^\/v1\/projects\/([^/]+)$/.exec(pathname)?.[1];
    if (pathname === "/v1/projects" && call.method === "GET") return snapshot();
    if (pathname === "/v1/projects/sync" && call.method === "POST") {
      for (const project of decodeSync(JSON.parse(call.body ?? "{}")).projects) {
        if (newer(project, projects.get(project.id))) projects.set(project.id, project);
      }
      return snapshot();
    }
    if (id !== undefined && call.method === "PUT") {
      const project = decodeProject(JSON.parse(call.body ?? "{}"));
      projects.set(project.id, project);
      return json(project);
    }
    if (id !== undefined && call.method === "DELETE") {
      const key = decodeURIComponent(id);
      const current = projects.get(key);
      if (current === undefined) return json({ error: "Not found" }, 404);
      const deletedAt = new Date().toISOString();
      projects.set(key, { ...current, deletedAt, updatedAt: deletedAt });
      return new Response(null, { status: 204 });
    }

    return standardHandler(call);
  };

  return { projects, handler };
};

/** A bare repo served over git's dumb HTTP protocol on loopback, so clones need no network. */
export const serveBareRepo = (root: string, owner: string, name: string) => {
  const source = makeTempGitRepo(root, `${name}-source`, { files: { "README.md": `# ${name}\n` } });
  const served = NodePath.join(root, "served");
  const bare = NodePath.join(served, owner, `${name}.git`);
  NodeFS.mkdirSync(NodePath.dirname(bare), { recursive: true });
  gitSync(root, "clone", "-q", "--bare", source, bare);
  gitSync(bare, "update-server-info");

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      const path = NodePath.normalize(decodeURIComponent(new URL(request.url).pathname));
      const file = NodePath.join(served, path);
      if (
        !file.startsWith(served) ||
        !NodeFS.existsSync(file) ||
        NodeFS.statSync(file).isDirectory()
      ) {
        return new Response("not found", { status: 404 });
      }
      return new Response(Bun.file(file));
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}/${owner}/${name}.git`,
    stop: () => server.stop(true),
  };
};
