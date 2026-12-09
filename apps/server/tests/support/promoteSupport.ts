import { spyOn } from "bun:test";
import * as Effect from "effect/Effect";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import type { PromotionModel } from "../../src/services/agent/agentPromoteOps.ts";
import { apiRequest } from "./appRun.ts";

export const MODEL_REPLY = JSON.stringify({
  name: "Parser Lead",
  purpose: "Owns the streaming parser rewrite.",
  conventions: "Run `bun test` before pushing.",
  memories: [
    {
      category: "decision",
      title: "Stream tokens",
      content: "Chosen to bound memory.",
      pinned: true,
    },
    {
      category: "convention",
      title: "Tests first",
      content: "Write the failing test first.",
      pinned: false,
    },
  ],
  scratchpad: "Next: handle trailing commas.",
});

export const layerWith = (promotionModel: PromotionModel) =>
  makeAppLayer({ dbPath: ":memory:" }, undefined, { wakeupDebounceMs: 60_000, promotionModel });

export const mockClaude = (prompts: HarnessTurnInput[] = []) =>
  spyOn(claudeAdapter, "runTurn").mockImplementation(
    async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
      prompts.push(input);
      const sessionId = input.providerSessionId ?? "promote-sess";
      input.emit({ kind: "session", providerSessionId: sessionId });
      return { finalText: "Parser streams tokens now.", providerSessionId: sessionId };
    },
  );

export const call = (threadId: string, body?: unknown) =>
  apiRequest("POST", `/api/threads/${threadId}/promote-to-agent`, body).pipe(
    Effect.flatMap((res) =>
      Effect.promise(async () => ({ status: res!.status, json: (await res!.json()) as unknown })),
    ),
  );
