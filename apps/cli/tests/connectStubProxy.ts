import {
  EnvironmentCapabilities,
  HandoffExportResult,
  HandoffImportedResult,
  HandoffImportInput,
  HandoffReleaseResult,
  LEAD_HANDOFF_FEATURE,
  type LinkedEnvironment,
  type ProjectCandidate,
  type ProjectTarget,
  ResolveProjectInput,
  ResolveProjectResult,
} from "@scuttle/contracts";
import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { decodeBody, jsonError } from "./connectStubHttp.ts";

const encodeCapabilities = Schema.encodeSync(EnvironmentCapabilities);
const encodeResolve = Schema.encodeSync(ResolveProjectResult);
const encodeImported = Schema.encodeSync(HandoffImportedResult);
const encodeExported = Schema.encodeSync(HandoffExportResult);
const encodeReleased = Schema.encodeSync(HandoffReleaseResult);

/** A move into a folder here is refused, so tests can watch one fail. */
const FULL_DISK = "/mnt/full/";

const STUB_PROJECT_ID = ProjectId.make("proj_remote_stub");

const stubProject = (cwd = "/workspace/remote"): ProjectCandidate => ({
  id: STUB_PROJECT_ID,
  name: "Remote workspace",
  path: cwd,
  defaultBranch: "main",
  cloudProjectId: null,
  isScratch: true,
});

const folderOf = (target: ProjectTarget | undefined) =>
  target?.kind === "cwd" ? target.cwd : undefined;
const matchOf = (target: ProjectTarget | undefined) =>
  target?.kind === "cwd" ? ("cwd" as const) : ("scratch" as const);

export const makeStubProxy = () => {
  let resolved = stubProject();
  const leads = new Map<ThreadId, HandoffImportInput>();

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
          features: [LEAD_HANDOFF_FEATURE],
          roles: [],
          roleModels: {},
          providers: [],
        }),
      );
    }

    if (method === "GET" && proxyPath === "/api/workspace") {
      return Response.json({ projects: [], threads: [], providers: [], agents: [] });
    }

    if (method === "GET" && proxyPath === "/api/delegations") return Response.json({ links: [] });

    if (method === "POST" && proxyPath === "/api/projects/resolve") {
      const body = await decodeBody(request, ResolveProjectInput);
      resolved = stubProject(folderOf(body?.target));

      return Response.json(
        encodeResolve({
          kind: "resolved",
          matchedBy: matchOf(body?.target),
          project: resolved,
          alternatives: [],
        }),
      );
    }

    if (method === "POST" && proxyPath === "/api/threads/handoff-import") {
      const body = await decodeBody(request, HandoffImportInput);
      if (body === null) return jsonError("Invalid handoff import.", 400);

      if (resolved.path.startsWith(FULL_DISK)) {
        return jsonError("There is no space left on the disk.", 400);
      }

      const threadId = ThreadId.make(body.record.thread.id);
      leads.set(threadId, body);

      return Response.json(
        encodeImported({
          threadId,
          cwd: resolved.path,
          project: resolved,
          matchedBy: "id",
          warnings: [],
        }),
      );
    }

    const step = /^\/api\/threads\/([^/]+)\/handoff-(export|release|complete|abort)$/.exec(
      proxyPath,
    );
    if (method !== "POST" || !step?.[1]) {
      return jsonError(`Unhandled proxy ${method} ${proxyPath}`, 404);
    }
    const lead = leads.get(ThreadId.make(decodeURIComponent(step[1])));
    if (lead === undefined) return jsonError("Remote thread not found.", 404);

    switch (step[2]) {
      case "export":
        return Response.json(
          encodeExported({
            record: lead.record,
            sessionEpoch: 0,
            lastTurnId: null,
            summary: lead.summary,
            workers: [],
            cloudProjectId: null,
          }),
        );
      case "release":
        return Response.json(
          encodeReleased({
            kind: "released",
            queued: [],
            workers: [],
            duties: { schedules: [], prWatches: [] },
          }),
        );
      default:
        return new Response(null, { status: 204 });
    }
  };
};
