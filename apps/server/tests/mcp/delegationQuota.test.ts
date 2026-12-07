import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { ModelSelection } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import type { DelegateTaskMcpInput } from "../../src/mcp/delegateTaskArgs.ts";
import { reportRateLimits } from "../../src/services/usage/limits/rateLimitFeed.ts";
import { makeLimitWindow } from "../../src/services/usage/limits/limitWindows.ts";
import { type CrewHarness, makeCrewHarness } from "../support/crewHarness.ts";

const seat = (providerId: "claude" | "codex" | "antigravity", model: string): ModelSelection => ({
  providerId: ProviderId.make(providerId),
  providerKind: providerId,
  model,
  effort: "high",
});
const OPUS = seat("claude", "claude-opus-5-5");
const SOL = seat("codex", "gpt-6.2-sol");
const GEMINI = seat("antigravity", "gemini-4-carbon");

describe("delegating to a tier seat whose plan quota is used up", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness();
    crew.useStack({ large: OPUS, xlarge: SOL });
  });
  afterEach(() => crew.dispose());

  const report = (providerId: "claude" | "codex", usedPercent: number) =>
    reportRateLimits(
      {
        id: ProviderId.make(providerId),
        kind: providerId,
        name: providerId,
        enabled: true,
        binaryPath: providerId,
        launchArgs: "",
        env: {},
      },
      [
        makeLimitWindow({
          id: "five_hour",
          usedPercent,
          windowMinutes: 300,
          resetsAt: "2099-01-01T00:00:00.000Z",
          label: "5-hour",
        }),
      ],
    );

  const delegate = (input: Partial<DelegateTaskMcpInput> = {}) =>
    crew.mcp.delegateTask(crew.captain, {
      title: "Build",
      brief: "Build it",
      role: "large",
      ...input,
    });

  it("runs the next healthy size and says which seat it skipped", async () => {
    report("claude", 100);

    const result = await delegate();

    expect(result).toMatchObject({
      model: SOL.model,
      providerId: "codex",
      modelSource: "role-tier",
    });
    expect(result.warnings?.find((w) => w.code === "quota_fallback")?.message).toContain(
      "The large seat (claude-opus-5-5) has used up its 5-hour limit",
    );
  });

  it("keeps the requested effort on the substitute seat", async () => {
    report("claude", 100);

    expect(await delegate({ effort: "low" })).toMatchObject({ model: SOL.model, effort: "low" });
  });

  it("keeps an explicitly named model even when its provider is out of quota", async () => {
    report("claude", 100);

    const result = await delegate({ providerId: "claude", model: OPUS.model });

    expect(result).toMatchObject({ model: OPUS.model, modelSource: "arguments" });
    expect(result.warnings).toBeUndefined();
  });

  it("keeps the configured seat while its quota is only low", async () => {
    report("claude", 99);

    expect(await delegate()).toMatchObject({ model: OPUS.model });
  });

  it("keeps the configured seat when every other seat is out of quota too", async () => {
    report("claude", 100);
    report("codex", 100);

    expect(await delegate()).toMatchObject({ model: OPUS.model });
  });

  it("skips a substitute the caller may not delegate to", async () => {
    crew.useStack({ large: OPUS, xlarge: GEMINI, max: SOL });
    report("claude", 100);

    expect(await delegate()).toMatchObject({ model: SOL.model });
  });
});
