import { describe, it, expect } from "bun:test";
import { contextOccupancyTokens } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { parseAcpUsage } from "../../src/providers/usageParsing.ts";
import { readAgentTokens } from "../../src/services/agent/agentTokens.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import { makeModelPerformanceService } from "../../src/services/ModelPerformanceService.ts";
import {
  readThreadById,
  readTurnById,
  recoverInterruptedThreads,
} from "../../src/services/threadStore.ts";
import {
  estimateTurnCost,
  recordHarnessResult,
  recordTurnPerformance,
} from "../../src/services/turnCost.ts";
import { launchTurnExecution, type ActiveRun } from "../../src/services/turnRunner.ts";
import { readScuttleTurnRows } from "../../src/services/usage/usageRows.ts";
import {
  makeDb,
  threadId,
  turnId,
  insertRunningTurn,
  MODEL,
  costRows,
} from "../support/turnCostHarness.ts";
import { fakeProviderConfig, writeFakeScript } from "../support/fakeProvider.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const occupancy = parseAcpUsage({ used: 380000, size: 1000000 })!;
const selection = { providerKind: "antigravity", providerId: "custom", model: MODEL };
const fixture = (cwd = "/p") => {
  const db = makeDb(null, cwd);
  insertRunningTurn(db, { usageJson: occupancy, assistantMessage: "streamed text" });
  db.run("UPDATE turns SET model_selection_json=?", [JSON.stringify(selection)]);
  db.run("UPDATE threads SET provider_kind='antigravity', provider_id='custom'");
  return db;
};

describe("ACP billing provenance", () => {
  const temp = useTempDirs();
  it("keeps occupancy in the context meter but out of restart costs and performance", async () => {
    using db = fixture();
    expect(contextOccupancyTokens(occupancy)).toBe(380000);
    expect(estimateTurnCost(MODEL, occupancy)).toBeUndefined();
    recoverInterruptedThreads(db);
    expect(costRows(db, turnId)).toEqual({ turn: 0, performance: [0] });
    expect(readAgentTokens(db, threadId).threads[0]?.processedTokens).toBeNull();
    expect(readScuttleTurnRows(db, "", "all", new Set())).toEqual([]);
    const run = await Effect.runPromise(
      makeModelPerformanceService(db).getRunByTurnOrDelegation({ turnId }),
    );
    expect(run?.inputTokens).toBe(0);
    expect(run?.cacheReadTokens).toBeUndefined();
    expect(readTurnById(db, turnId, readThreadById(db, threadId)!.modelSelection)?.usage).toEqual(
      occupancy,
    );
  });
  it("recognizes the legacy interruption fingerprint without hiding a measured miss", async () => {
    using db = fixture();
    const legacy = {
      inputTokens: 380000,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      contextWindowTokens: 1000000,
    };
    db.run("UPDATE turns SET status='interrupted',cost_usd=2,usage_json=?,cost_detail_json=?", [
      JSON.stringify(legacy),
      JSON.stringify({ turnTotals: legacy }),
    ]);
    recordTurnPerformance(
      db,
      { ...selection, turnId, threadId, costUsd: 2, durationMs: 1000 },
      legacy,
      new Date().toISOString(),
    );
    db.run("UPDATE model_performance_runs SET cache_read_known=NULL");
    const run = await Effect.runPromise(
      makeModelPerformanceService(db).getRunByTurnOrDelegation({ turnId }),
    );
    expect(run?.inputTokens).toBe(0);
    expect(run?.costUsd).toBe(0);
    expect(readAgentTokens(db, threadId).totals.processedTokens).toBe(0);
    expect(readAgentTokens(db, threadId).costUsd).toBe(0);
    expect(readScuttleTurnRows(db, "", "all", new Set())).toEqual([]);
    recordHarnessResult(db, threadId, turnId, { turnTotals: legacy });
    expect(readAgentTokens(db, threadId).totals.inputTokens).toBe(380000);
    expect(readScuttleTurnRows(db, "", "all", new Set())[0]?.cacheMeasured).toBe(true);
  });
  it("separates a missing counter from an explicit zero", () => {
    using db = fixture();
    const counts = { inputTokens: 400, outputTokens: 9 };
    const unknown = parseAcpUsage({ usage: counts })!;
    recordHarnessResult(db, threadId, turnId, { turnTotals: unknown });
    expect(unknown.cacheReadTokens).toBeUndefined();
    expect(readAgentTokens(db, threadId).totals.cacheMeasuredTokens).toBe(0);
    const miss = parseAcpUsage({ usage: { ...counts, cachedReadTokens: 0 } })!;
    expect(miss.cacheReadTokens).toBe(0);
    recordHarnessResult(db, threadId, turnId, { turnTotals: miss });
    const totals = readAgentTokens(db, threadId).totals;
    expect(totals.cacheMeasuredTokens ?? totals.inputTokens).toBe(400);
    expect(totals.cacheReadTokens).toBe(0);
  });
  it.each([true, false])(
    "settles a cancelled prompt with final counters = %s",
    async (measured) => {
      const dir = temp.make("scuttle-cancel-");
      using db = fixture(dir);
      const script = writeFakeScript(
        dir,
        "acp-cancel",
        `
const rl=(await import("node:readline")).createInterface({input:process.stdin});
const send=obj=>console.log(JSON.stringify({jsonrpc:"2.0",...obj}));
let pending;
rl.on("line",line=>{
 const {id,method,result}=JSON.parse(line);
 if(method==="session/prompt"){
   pending=id;
   for (const update of [{sessionUpdate:"usage_update",used:380000,size:1000000},{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"partial"}}])
      send({method:"session/update",params:{sessionId:"sid",update}});
 } else if(method==="session/cancel"){
   send({method:"session/update",params:{sessionId:"sid",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"too late"}}}});
   send({id:"late",method:"session/request_permission",params:{options:[{optionId:"yes",kind:"allow_once"}]}});
 } else if(id==="late"){
   if(result.outcome.outcome!=="cancelled") process.exit(1);
   setTimeout(()=>send({id:pending,result:{stopReason:"cancelled",usage:${measured ? "{inputTokens:1000,outputTokens:1,cachedReadTokens:900}" : "undefined"}}}),35);
 } else send({id,result:method==="session/new"?{sessionId:"sid"}:{}});
});`,
      );
      const thread = readThreadById(db, threadId)!;
      const turn = readTurnById(db, turnId, thread.modelSelection)!;
      const eventBus = await Effect.runPromise(Effect.provide(EventBus.EventBus, EventBus.layer));
      const activeRuns = new Map<string, ActiveRun>();
      eventBus.subscribe((event) => {
        if (event.kind === "turn.delta" && event.delta === "partial")
          activeRuns.get(threadId)?.controller.abort();
      });
      launchTurnExecution(
        {
          db,
          eventBus,
          activeRuns,
          pendingApprovals: new Map(),
          updateThreadStatus: () => null,
          onProjectActivity: () => {},
          maxTurnMs: 4000,
        },
        thread,
        turn,
        "go",
        fakeProviderConfig("custom", "antigravity", script),
      );
      await activeRuns.get(threadId)!.donePromise;
      const result = readTurnById(db, turnId, thread.modelSelection)!;
      expect(result.status).toBe("interrupted");
      expect(result.assistantMessage).toBe("partial");
      expect(result.usage?.contextTokens).toBe(380000);
      expect(readThreadById(db, threadId)?.lastUsage?.contextTokens).toBe(380000);
      const report = readAgentTokens(db, threadId);
      expect(report.totals.inputTokens).toBe(measured ? 100 : 0);
      expect(report.totals.outputTokens).toBe(measured ? 1 : 0);
      expect(report.totals.cacheReadTokens).toBe(measured ? 900 : 0);
      expect(report.costUsd > 0).toBe(measured);
      expect(costRows(db, turnId).performance).toEqual([report.costUsd]);
    },
  );
});
