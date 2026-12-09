import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type { ModelSelection, ProviderConfig, ProviderKind, Thread } from "@scuttle/contracts";
import { AgentId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { existsSync } from "node:fs";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import type { HarnessAdapter, HarnessTurnInput } from "../../src/providers/types.ts";
import type * as ProviderService from "../../src/services/ProviderService.ts";
import {
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";
import {
  PROMOTION_MAX_OUTPUT_CHARS,
  makePromotionModel,
} from "../../src/services/agent/agentPromoteOps.ts";

const selection = (kind: ProviderKind): ModelSelection => ({
  providerId: ProviderId.make(kind),
  providerKind: kind,
  model: `${kind}-model`,
});

const THREAD_CWD = "/work/checkout-with-secrets";

const thread = (kind: ProviderKind): Thread => ({
  id: ThreadId.make("thread-1"),
  projectId: ProjectId.make("project-1"),
  projectName: "widgets",
  title: "Parser",
  runtime: "local",
  branch: "main",
  cwd: THREAD_CWD,
  modelSelection: selection(kind),
  runtimeMode: "auto-accept-edits",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

const setup = (seedKind: ProviderKind) => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  writeModelStackEnabled(db, true);
  writeModelTierScope(db, { kind: "global" }, { nano: selection(seedKind) });
  const turns: HarnessTurnInput[] = [];
  const seenCwds: Array<{ cwd: string; existed: boolean }> = [];
  const adapter: HarnessAdapter = {
    kind: seedKind,
    probe: () => Effect.die("not used"),
    runTurn: async (input) => {
      turns.push(input);
      seenCwds.push({ cwd: input.cwd, existed: existsSync(input.cwd) });
      input.emit({ kind: "assistant.delta", text: "{}" });
      return { finalText: "{}" };
    },
  };
  const providers = {
    getConfig: (id: ProviderId) =>
      Effect.succeed<ProviderConfig>({
        id,
        kind: seedKind,
        name: seedKind,
        enabled: true,
        binaryPath: seedKind,
        launchArgs: "",
      }),
  } as unknown as ProviderService.ProviderService["Service"];
  const model = makePromotionModel({
    db,
    providers,
    dataDir: undefined,
    adapterFor: () => adapter,
  });
  return { model, turns, seenCwds };
};

const run = (model: ReturnType<typeof setup>["model"], origin: Thread, caller?: ProviderKind) =>
  model({
    thread: origin,
    agentId: AgentId.make("agent-1"),
    prompt: "prompt",
    ...(caller !== undefined ? { caller: { providerKind: caller } } : {}),
  });

describe("promotion seed model", () => {
  it("runs in an empty temporary directory, never the thread checkout, and removes it afterwards", async () => {
    const { model, turns, seenCwds } = setup("claude");

    await run(model, thread("claude"));

    expect(turns).toHaveLength(1);
    expect(seenCwds[0]!.cwd).not.toBe(THREAD_CWD);
    expect(seenCwds[0]!.existed).toBe(true);
    expect(existsSync(seenCwds[0]!.cwd)).toBe(false);
    expect(turns[0]!.runtimeMode).toBe("approval-required");
  });

  it("stops a runaway reply at the output cap", async () => {
    const db = new Database(":memory:");
    applyScuttleMigrations(db);
    writeModelStackEnabled(db, true);
    writeModelTierScope(db, { kind: "global" }, { nano: selection("claude") });
    const adapter: HarnessAdapter = {
      kind: "claude",
      probe: () => Effect.die("not used"),
      runTurn: async (input) => {
        for (let i = 0; i < 100 && !input.signal.aborted; i += 1) {
          input.emit({ kind: "assistant.delta", text: "x".repeat(PROMOTION_MAX_OUTPUT_CHARS / 4) });
        }
        return { finalText: "never reached" };
      },
    };
    const providers = {
      getConfig: (id: ProviderId) =>
        Effect.succeed<ProviderConfig>({
          id,
          kind: "claude",
          name: "claude",
          enabled: true,
          binaryPath: "claude",
          launchArgs: "",
        }),
    } as unknown as ProviderService.ProviderService["Service"];

    const reply = await makePromotionModel({
      db,
      providers,
      dataDir: undefined,
      adapterFor: () => adapter,
    })({ thread: thread("claude"), agentId: AgentId.make("agent-1"), prompt: "p" });

    expect(reply).toBeUndefined();
  });

  it("never starts an Antigravity seed model for a non-Antigravity caller, even for an Antigravity thread", async () => {
    const { model, turns } = setup("antigravity");

    expect(await run(model, thread("antigravity"), "claude")).toBeUndefined();
    expect(await run(model, thread("antigravity"), "codex")).toBeUndefined();
    expect(
      await model({
        thread: thread("antigravity"),
        agentId: AgentId.make("agent-1"),
        prompt: "prompt",
        caller: { providerKind: undefined },
      }),
    ).toBeUndefined();
    expect(turns).toHaveLength(0);
  });

  it("uses the thread's own provider as the caller for user-initiated promotion", async () => {
    const { model, turns } = setup("antigravity");

    expect(await run(model, thread("antigravity"))).toBe("{}");
    expect(await run(model, thread("claude"))).toBeUndefined();
    expect(turns).toHaveLength(1);
  });

  it("starts an Antigravity seed model for an Antigravity caller", async () => {
    const { model, turns } = setup("antigravity");

    expect(await run(model, thread("claude"), "antigravity")).toBe("{}");
    expect(turns).toHaveLength(1);
  });
});
