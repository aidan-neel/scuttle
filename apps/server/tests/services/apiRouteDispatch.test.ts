import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import { runApp } from "../support/appRun.ts";

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

const call = (path: string, init?: RequestInit) =>
  Effect.flatMap(
    handleApiRequest(
      new Request(`http://127.0.0.1${path}`, init),
      new URL(`http://127.0.0.1${path}`),
    ),
    (response) =>
      Effect.promise(async () => ({
        status: response?.status ?? null,
        body: response === null ? null : await response.json(),
      })),
  );

describe("API route dispatch by first segment", () => {
  it("reaches the owning module or core handler for every segment shape", async () => {
    await runApp(() =>
      Effect.gen(function* () {
        const health = yield* call("/api/health");
        expect(health.status).toBe(200);
        expect(field(health.body, "status")).toBe("ok");

        const workspace = yield* call("/api/workspace");
        expect(workspace.status).toBe(200);
        expect(Array.isArray(field(workspace.body, "projects"))).toBe(true);
        expect(Array.isArray(field(workspace.body, "threads"))).toBe(true);

        const projects = yield* call("/api/projects");
        expect(projects.status).toBe(200);
        expect(Array.isArray(projects.body)).toBe(true);

        const agents = yield* call("/api/agents");
        expect(agents.status).toBe(200);
        expect(Array.isArray(agents.body)).toBe(true);

        const servers = yield* call("/api/mcp-servers");
        expect(servers.status).toBe(200);
        expect(Array.isArray(servers.body)).toBe(true);

        const settings = yield* call("/api/skill-settings");
        expect(settings.status).toBe(200);

        const unknown = yield* call("/api/not-a-route");
        expect(unknown.status).toBeNull();

        const missingThread = yield* call("/api/threads/missing-thread");
        expect(missingThread.status).toBe(404);
      }),
    );
  });

  it("keeps overlapping /api/threads prefixes with their original precedence", async () => {
    await runApp(() =>
      Effect.gen(function* () {
        const search = yield* call("/api/threads/search?q=anything");
        expect(search.status).toBe(200);
        expect(field(search.body, "query")).toBe("anything");
        expect(field(search.body, "matches")).toEqual([]);

        const missing = yield* call("/api/threads/search/deeper");
        expect(missing.status).toBeNull();
      }),
    );
  });
});
