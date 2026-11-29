import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { ROSTER_HEADING } from "../../src/services/agent/agentRoster.ts";

const rosterSection = (context: string): string => {
  const start = context.indexOf(ROSTER_HEADING);
  if (start === -1) throw new Error("Agent context is missing the roster.");
  const end = context.indexOf("\n\n", start);
  return context.slice(start + ROSTER_HEADING.length + 1, end === -1 ? undefined : end);
};

describe("agent roster context", () => {
  let tempDir = "";

  beforeAll(() => {
    tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-roster-"));
    for (const name of ["alpha", "beta"]) {
      const repo = NodePath.join(tempDir, name);
      NodeFS.mkdirSync(repo);
      Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: repo });
    }
  });

  afterAll(() => {
    NodeFS.rmSync(tempDir, { recursive: true, force: true });
  });

  it("lists the project's other agents live, says none when alone, and drops deleted agents", async () => {
    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath: ":memory:" }, undefined, { enableCheckInScheduler: false }),
    );
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const alpha = yield* projects.create({ path: NodePath.join(tempDir, "alpha") });
          yield* projects.create({ path: NodePath.join(tempDir, "beta") });
          const lead = (yield* agents.list()).find((a) => a.projectId === alpha.id);
          if (lead === undefined) throw new Error("Expected a seeded agent.");

          expect(rosterSection(yield* agents.buildAgentContext(lead.id))).toBe("- none");

          const helper = yield* agents.create({
            projectId: alpha.id,
            name: "Helper",
            purpose: "Owns release notes",
          });
          expect(rosterSection(yield* agents.buildAgentContext(lead.id))).toBe(
            `- Helper (${helper.id}): Owns release notes`,
          );

          yield* agents.remove(helper.id);
          expect(rosterSection(yield* agents.buildAgentContext(lead.id))).toBe("- none");
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });
});
