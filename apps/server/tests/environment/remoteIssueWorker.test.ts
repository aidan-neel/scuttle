import { expect, it, spyOn } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import { executeMcpTool } from "../../src/mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { AgentService } from "../../src/services/AgentService.ts";
import { ProjectService } from "../../src/services/ProjectService.ts";
import { initialProbingSnapshot } from "../../src/services/providerConfigHelpers.ts";
import { SONNET_4_5 } from "../support/appRun.ts";
import { removeDir } from "../support/removeDir.ts";
import { bId, twoServerHarness } from "./twoServerHarness.ts";

it("returns the issue's worker on a linked machine instead of starting a second one", async () => {
  const probe = spyOn(claudeAdapter, "probe").mockImplementation((config) =>
    Effect.succeed({ ...initialProbingSnapshot(config), status: "ready", models: [] }),
  );
  const runTurn = spyOn(claudeAdapter, "runTurn").mockImplementation(
    (input) =>
      new Promise((resolve) => {
        input.signal.addEventListener("abort", () => resolve({ interrupted: true }), {
          once: true,
        });
      }),
  );
  const root = mkdtempSync(join(tmpdir(), "scuttle-remote-issue-"));
  const harness = await twoServerHarness();
  try {
    const run = harness.a.runtime.runPromise;
    const agents = await run(AgentService);
    const project = await run((await run(ProjectService)).create({ path: root, name: "widgets" }));
    const agent = (await run(agents.list())).find((a) => a.projectId === project.id)!;
    const issue = await run(agents.createIssue(agent.id, { title: "Crash" }));
    const deps = await run(buildScuttleMcpDeps);
    const session = {
      threadId: agent.primaryThreadId,
      projectId: project.id,
      agentId: agent.id,
      createdAt: 0,
      lastSeenAt: 0,
    };
    const delegate = (title: string, extra: Record<string, unknown> = {}) =>
      executeMcpTool(
        "scuttle_delegate_task",
        {
          title,
          brief: `Do ${title}`,
          runtime: "local",
          environmentId: bId,
          scratch: true,
          issueId: issue.key,
          providerId: SONNET_4_5.providerId,
          model: SONNET_4_5.model,
          ...extra,
        },
        session,
        deps,
      );

    const results = await Promise.all([delegate("One"), delegate("Two")]);
    const onPurpose = await delegate("Three", { allowSecondWorker: true });

    const reused = results.filter((result) => Reflect.get(Object(result), "existing") === true);
    const [started] = results.filter((result) => !reused.includes(result));
    expect(reused).toHaveLength(1);
    expect(reused[0]).toMatchObject({ title: Reflect.get(Object(started), "title") });
    expect(onPurpose).toMatchObject({ title: "Three" });
    expect(onPurpose).not.toHaveProperty("existing");
  } finally {
    await harness.stop();
    probe.mockRestore();
    runTurn.mockRestore();
    removeDir(root);
  }
}, 30_000);
