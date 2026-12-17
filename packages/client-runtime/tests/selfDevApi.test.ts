import { describe, expect, it } from "bun:test";
import { describeApiError } from "../src/httpHelpers.ts";
import { createScuttleSelfDevApi } from "../src/selfDevApi.ts";

const ACTIVE_BUILD = {
  generationId: "gen-1",
  sourcePath: "/repo",
  branch: "feat/self-development",
  headSha: "abc123",
  dirty: false,
  threadId: null,
  appliedAt: "2026-12-16T00:00:00.000Z",
  webDistDir: "/repo/apps/web/dist",
  webBuildId: "web-1",
  serverScriptPath: "/repo/server/server.mjs",
  layers: ["web"],
  pendingAck: false,
};

const STATUS = {
  settings: {
    enabled: true,
    projectId: "proj-1",
    autoApplyAgentChanges: true,
    autoRestartServer: false,
  },
  detectedProjects: [
    {
      projectId: "proj-1",
      name: "scuttle",
      path: "/repo",
      gitCommonDir: "/repo/.git",
    },
  ],
  state: "applied",
  activeBuild: ACTIVE_BUILD,
  pendingServerBuild: null,
  nativeRebuildRequired: false,
  nativeChangedFiles: [],
  lastError: null,
  lastBuildOutput: "built",
  lastAttemptAt: "2026-12-16T00:00:00.000Z",
  runtimeMode: "desktop",
  canLiveSwapWeb: true,
  canLiveRestartServer: true,
};

const APPLY_RESULT = {
  status: STATUS,
  appliedWeb: true,
  stagedServer: false,
  serverRestartQueued: false,
  nativeRebuildRequired: false,
  changedAreas: ["web"],
  summary: "Applied web build",
};

interface Captured {
  readonly route: string;
  readonly body: unknown;
}

const stubFetch = (respond: (url: string) => { status?: number; body?: unknown }) => {
  const calls: Captured[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input).replace("http://host:1", "");
    calls.push({ route: `${init?.method ?? "GET"} ${url}`, body: init?.body });
    const { status = 200, body = null } = respond(url);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { calls, fetchImpl };
};

describe("createScuttleSelfDevApi", () => {
  it("calls each self-development endpoint and decodes the responses", async () => {
    const { calls, fetchImpl } = stubFetch((url) =>
      url.endsWith("/apply") ? { body: APPLY_RESULT } : { body: STATUS },
    );
    const api = createScuttleSelfDevApi("http://host:1/", fetchImpl);

    expect((await api.getStatus()).state).toBe("applied");
    expect((await api.updateSettings({ enabled: false, projectId: null })).state).toBe("applied");
    expect((await api.apply({ cwd: "/repo", scope: "web" })).appliedWeb).toBe(true);
    expect((await api.apply()).changedAreas).toEqual(["web"]);
    expect((await api.ack({ generationId: "gen-1" })).state).toBe("applied");
    expect((await api.revert()).state).toBe("applied");

    expect(calls.map((call) => call.route)).toEqual([
      "GET /api/self-dev",
      "PATCH /api/self-dev/settings",
      "POST /api/self-dev/apply",
      "POST /api/self-dev/apply",
      "POST /api/self-dev/ack",
      "POST /api/self-dev/revert",
    ]);
    expect(calls[1]?.body).toBe(JSON.stringify({ enabled: false, projectId: null }));
    expect(calls[2]?.body).toBe(JSON.stringify({ cwd: "/repo", scope: "web" }));
    expect(calls[3]?.body).toBe(JSON.stringify({}));
    expect(calls[4]?.body).toBe(JSON.stringify({ generationId: "gen-1" }));
    expect(calls[5]?.body).toBeUndefined();
  });

  it("rejects a response that does not match the contract", async () => {
    const { fetchImpl } = stubFetch(() => ({ body: { ...STATUS, state: "exploded" } }));

    await expect(
      createScuttleSelfDevApi("http://host:1", fetchImpl).getStatus(),
    ).rejects.toBeDefined();
  });

  it("surfaces the server's error message when a request fails", async () => {
    const { fetchImpl } = stubFetch(() => ({
      status: 409,
      body: { error: "Build is in progress." },
    }));
    const error = await createScuttleSelfDevApi("http://host:1", fetchImpl)
      .apply()
      .catch((cause: unknown) => cause);

    expect(describeApiError(error, "fallback")).toBe("Build is in progress.");
  });
});
