import { describe, expect, it, spyOn } from "bun:test";
import { AgentDelegation } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { apiRequest, awaitTurn, runApp, startThread } from "../support/appRun.ts";
import { layerWith, mockClaude } from "../support/promoteSupport.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const decodeDelegation = Schema.decodeUnknownSync(AgentDelegation);

describe("delegation created while its parent thread is promoted", () => {
  const temp = useTempDirs();

  it("inserts the worker under the Bot that took the parent thread over", async () => {
    const { repo } = temp.gitRepo("scuttle-promote-race-");
    const spy = mockClaude();
    try {
      await runApp(
        (events) =>
          Effect.gen(function* () {
            const agents = yield* AgentService.AgentService;
            const threads = yield* ThreadService.ThreadService;
            const started = yield* startThread(repo, "widgets", "Rewrite the parser");
            yield* awaitTurn(events, { userMessage: "Rewrite the parser" });
            const parentId = started.thread.id;
            const createIdle = threads.createIdle.bind(threads);
            let promotedAgentId: string | undefined;
            spyOn(threads, "createIdle").mockImplementation((input) =>
              createIdle(input).pipe(
                Effect.tap(() =>
                  agents.promoteThread(parentId, {}).pipe(
                    Effect.tap((result) =>
                      Effect.sync(() => {
                        promotedAgentId = result.agent.id;
                      }),
                    ),
                    Effect.orDie,
                  ),
                ),
              ),
            );

            const res = yield* apiRequest("POST", `/api/threads/${parentId}/delegations`, {
              title: "Racing worker",
              brief: "Work",
              runtime: "local",
            });
            const delegation = decodeDelegation(
              yield* Effect.promise(() => res!.json() as Promise<unknown>),
            );

            expect(promotedAgentId).toBeDefined();
            expect(delegation.agentId).toBe(promotedAgentId as never);
          }),
        layerWith(async () => undefined),
      );
    } finally {
      spy.mockRestore();
    }
  });
});
