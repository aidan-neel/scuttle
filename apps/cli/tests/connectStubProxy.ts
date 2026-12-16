import {
  EnvironmentCapabilities,
  HandoffExportResult,
  HandoffImportedResult,
  HandoffImportInput,
  type LinkedEnvironment,
  type ProjectCandidate,
  ResolveProjectInput,
  ResolveProjectResult,
  type Thread,
} from "@scuttle/contracts";
import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { decodeBody, jsonError } from "./connectStubHttp.ts";

const encodeCapabilities = Schema.encodeSync(EnvironmentCapabilities);
const encodeResolve = Schema.encodeSync(ResolveProjectResult);
const encodeImported = Schema.encodeSync(HandoffImportedResult);
const encodeExported = Schema.encodeSync(HandoffExportResult);

const STUB_PROJECT_ID = ProjectId.make("proj_remote_stub");

const stubProject = (cwd = "/workspace/remote"): ProjectCandidate => ({
  id: STUB_PROJECT_ID,
  name: "Remote workspace",
  path: cwd,
  defaultBranch: "main",
  cloudProjectId: null,
  isScratch: true,
});

export const makeStubProxy = () => {
  const importedThreads = new Map<string, Thread>();

  return async (
    request: Request,
    method: string,
    proxyPath: string,
    environment: LinkedEnvironment,
  ): Promise<Response> => {
    if (method === "GET" && proxyPath === "/api/health") {
      return Response.json({
        ok: true,
        linkedEnvironment: { id: environment.id, name: environment.name },
      });
    }

    if (method === "GET" && proxyPath === "/api/capabilities") {
      return Response.json(
        encodeCapabilities({
          protocolVersion: 1,
          serverVersion: environment.scuttleVersion ?? "0.0.0-stub",
          environment: { id: environment.id, name: environment.name },
          features: ["handoff"],
          roles: [],
          roleModels: {},
          providers: [],
        }),
      );
    }

    if (method === "POST" && proxyPath === "/api/projects/resolve") {
      const body = await decodeBody(request, ResolveProjectInput);
      const cwd = body?.target.kind === "cwd" ? body.target.cwd : "/workspace/remote";
      const matchedBy = body?.target.kind === "cwd" ? "cwd" : "scratch";

      return Response.json(
        encodeResolve({
          kind: "resolved",
          matchedBy,
          project: stubProject(cwd),
          alternatives: [],
        }),
      );
    }

    if (method === "POST" && proxyPath === "/api/threads/handoff-import") {
      const body = await decodeBody(request, HandoffImportInput);
      if (body === null) return jsonError("Invalid handoff import.", 400);

      const cwd = body.project.kind === "cwd" ? body.project.cwd : "/workspace/remote";
      const project = stubProject(cwd);
      const now = new Date().toISOString();
      const thread: Thread = {
        id: ThreadId.make(`remote_${crypto.randomUUID()}`),
        projectId: project.id,
        projectName: project.name,
        title: body.title,
        runtime: "local",
        branch: body.branch ?? "main",
        cwd: project.path,
        modelSelection: body.modelSelection,
        runtimeMode: body.runtimeMode,
        interactionMode: body.interactionMode,
        status: { kind: "idle" },
        activeSummary: body.summary,
        createdAt: now,
        updatedAt: now,
      };
      importedThreads.set(thread.id, thread);

      return Response.json(
        encodeImported({
          thread,
          project,
          matchedBy: body.project.kind === "cwd" ? "cwd" : "scratch",
          warnings: [],
        }),
      );
    }

    const completeMatch = /^\/api\/threads\/([^/]+)\/handoff-(complete|abort)$/.exec(proxyPath);
    if (method === "POST" && completeMatch?.[1] !== undefined) {
      return Response.json({ ok: true });
    }

    const exportMatch = /^\/api\/threads\/([^/]+)\/handoff-export$/.exec(proxyPath);
    if (method === "POST" && exportMatch?.[1] !== undefined) {
      const thread = importedThreads.get(decodeURIComponent(exportMatch[1]));
      if (thread === undefined) return jsonError("Remote thread not found.", 404);

      return Response.json(
        encodeExported({
          thread,
          summary: thread.activeSummary ?? "",
          queued: [],
          branch: thread.branch,
          cloudProjectId: null,
        }),
      );
    }

    return jsonError(`Unhandled proxy ${method} ${proxyPath}`, 404);
  };
};
