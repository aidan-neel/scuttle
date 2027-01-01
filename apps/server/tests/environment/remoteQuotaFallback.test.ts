import { Database } from "bun:sqlite";
import { expect, it, spyOn } from "bun:test";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { executeMcpTool } from "../../src/mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { ProviderQuotaError } from "../../src/providers/quotaError.ts";
import { listDelegationsByParentThread } from "../../src/services/agent/agentWorkStore.ts";
import {
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";
import { ProjectService } from "../../src/services/ProjectService.ts";
import { initialProbingSnapshot } from "../../src/services/providerConfigHelpers.ts";
import { ThreadService } from "../../src/services/ThreadService.ts";
import { SONNET_4_5 } from "../support/appRun.ts";
import { waitUntil } from "../support/wait.ts";
import { signedInFetch } from "../support/signedIn.ts";
import { bId, twoServerHarness } from "./twoServerHarness.ts";

const seat = (model: string) => ({
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model,
});

it("mirrors a linked machine's model switch onto the lead's worker", async () => {
  const probe = spyOn(claudeAdapter, "probe").mockImplementation((config) =>
    Effect.succeed({ ...initialProbingSnapshot(config), status: "ready", models: [] }),
  );
  const runTurn = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
    if (input.model === "out-of-quota") throw new ProviderQuotaError("Weekly limit reached");
    return { finalText: "Done." };
  });
  const harness = await twoServerHarness();
  try {
    const run = harness.a.runtime.runPromise;
    const { db } = await run(SqliteDatabase);
    using remoteDb = new Database(harness.bPath);
    writeModelStackEnabled(remoteDb, true);
    writeModelTierScope(
      remoteDb,
      { kind: "global" },
      { medium: seat("out-of-quota"), high: seat("has-quota") },
    );
    const project = await run((await run(ProjectService)).ensureScratch({}));
    const lead = await run(
      (await run(ThreadService)).createIdle({
        projectId: project.id,
        title: "Lead",
        modelSelection: SONNET_4_5,
        runtime: "local",
        branch: "main",
      }),
    );

    await signedInFetch(harness.b)(`${harness.b.url}/api/providers/claude`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });

    await executeMcpTool(
      "scuttle_delegate_task",
      {
        title: "Inspect",
        brief: "Check it",
        role: "medium",
        runtime: "local",
        environmentId: bId,
        scratch: true,
      },
      { threadId: lead.id, projectId: project.id, createdAt: 0, lastSeenAt: 0 },
      await run(buildScuttleMcpDeps),
    );
    const mirrored = () => listDelegationsByParentThread(db, lead.id)[0];
    await waitUntil(() => mirrored()?.status === "completed");

    expect(mirrored()).toMatchObject({
      modelSelection: { model: "has-quota" },
      modelFallback: { ruledOut: [{ model: "out-of-quota", reason: "Weekly limit reached" }] },
    });
  } finally {
    await harness.stop();
    probe.mockRestore();
    runTurn.mockRestore();
  }
}, 30_000);
