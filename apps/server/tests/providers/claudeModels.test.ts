import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import { defaultProviderConfigs, getBuiltInProviderSpec } from "../../src/providers/catalog.ts";
import { probeClaude } from "../../src/providers/claudeAdapter.ts";
import { initialProbingSnapshot } from "../../src/services/providerConfigHelpers.ts";

const fallback = getBuiltInProviderSpec("claude").fallbackModels;
const config = {
  ...defaultProviderConfigs().find((entry) => entry.kind === "claude")!,
  binaryPath: process.execPath,
  env: { ANTHROPIC_API_KEY: "test" },
};

const response = (models: unknown, account = {}) =>
  JSON.stringify({
    type: "control_response",
    response: { subtype: "success", request_id: "models", response: { models, account } },
  });

const probe = async (initialize: () => Promise<string>) => {
  const warnings: string[] = [];
  const logger = Logger.layer([
    Logger.make(({ logLevel, message }) => {
      if (logLevel === "Warn") warnings.push(String(message));
    }),
  ]);
  const snapshot = await Effect.runPromise(
    probeClaude(
      config,
      { dataDir: import.meta.dir },
      {
        version: async () => ({ ok: true, stdout: "2.1.354 (Claude Code)", stderr: "" }),
        initialize,
      },
    ).pipe(Effect.provide(logger)),
  );
  return { snapshot, warnings };
};

describe("Claude fallback models", () => {
  it("shows the fallback immediately, keeping Opus 5.5 as the sole default", () => {
    const snapshot = initialProbingSnapshot(config);
    expect(snapshot.status).toBe("probing");
    expect(snapshot.models).toEqual(fallback);
    expect(snapshot.models.filter((model) => model.isDefault).map((model) => model.slug)).toEqual([
      "claude-opus-5-5",
    ]);
    expect(snapshot.models[0]?.slug).toBe(config.defaultModel);
    expect(snapshot.models.map((model) => model.name)).toContain("Claude Opus 5.6");
    expect(snapshot.models.map((model) => model.name)).toContain("Claude Sonnet 5.6");
  });
});

describe("Claude Code discovery", () => {
  it("aborts in-flight discovery when the startup probe scope closes", async () => {
    const started = Promise.withResolvers<AbortSignal>();
    const signal = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.forkScoped(
            probeClaude(
              config,
              { dataDir: import.meta.dir },
              {
                version: async () => ({ ok: true, stdout: "2.1.354", stderr: "" }),
                initialize: (_command, _env, signal) =>
                  new Promise<string>((resolve) => {
                    signal.addEventListener("abort", () => resolve(""), { once: true });
                    started.resolve(signal);
                  }),
              },
            ),
          );
          return yield* Effect.promise(() => started.promise);
        }),
      ),
    );
    expect(signal.aborted).toBe(true);
  });

  it("publishes new canonical models and collapses aliases without adopting the CLI default", async () => {
    const { snapshot, warnings } = await probe(
      async () =>
        '{"type":"system"}\n' +
        response([
          {
            value: "default",
            resolvedModel: "claude-opus-6-1",
            displayName: "Default (recommended)",
          },
          {
            value: "opus",
            resolvedModel: "claude-opus-6-1",
            displayName: "Opus Next",
            supportedEffortLevels: ["low", "medium"],
          },
          { value: "claude-sonnet-6-2" },
        ]),
    );
    expect(warnings).toEqual([]);
    expect(snapshot.status).toBe("ready");
    expect(snapshot.defaultModel).toBe("claude-opus-5-5");
    expect(snapshot.models.filter((m) => m.isDefault)).toEqual(fallback.filter((m) => m.isDefault));
    expect(snapshot.models).toHaveLength(3);
    expect(snapshot.models).toContainEqual({
      slug: "claude-opus-6-1",
      name: "Opus Next",
      efforts: ["low", "medium"],
      defaultEffort: "low",
    });
    expect(snapshot.models.find((m) => m.slug === "claude-sonnet-6-2")?.name).toBe(
      "Claude Sonnet 6.2",
    );
  });

  it("uses reported effort support, then exact and nearest family settings", async () => {
    const { snapshot } = await probe(async () =>
      response([
        { value: "claude-opus-5-5", supportedEffortLevels: ["medium", "high"] },
        { value: "claude-sonnet-5-5", supportsEffort: false },
        { value: "claude-haiku-5-5" },
        { value: "claude-haiku-5-7" },
        { value: "claude-opus-4-5" },
        { value: "claude-fable-6-1" },
      ]),
    );
    const model = (slug: string) => snapshot.models.find((m) => m.slug === slug);
    expect(model("claude-opus-5-5")).toMatchObject({
      isDefault: true,
      efforts: ["medium", "high"],
      defaultEffort: "high",
    });
    expect(model("claude-sonnet-5-5")?.efforts).toEqual([]);
    expect(model("claude-sonnet-5-5")?.defaultEffort).toBeUndefined();
    for (const slug of ["claude-haiku-5-5", "claude-haiku-5-7"])
      expect(model(slug)).toMatchObject({
        efforts: ["low", "medium", "high"],
        defaultEffort: "medium",
      });
    expect(model("claude-opus-4-5")?.efforts).toEqual(["low", "medium", "high", "max"]);
    expect(model("claude-fable-6-1")?.efforts).toEqual(fallback[0]?.efforts);
  });

  it("logs process failures and preserves the full fallback for a usable CLI", async () => {
    const { snapshot, warnings } = await probe(async () => {
      throw new Error("offline");
    });
    expect(snapshot.status).toBe("ready");
    expect(snapshot.models).toEqual(fallback);
    expect(warnings).toEqual([expect.stringContaining("offline")]);
  });

  it("logs a rejected control request without exposing credentials", async () => {
    const { snapshot, warnings } = await probe(async () =>
      JSON.stringify({
        type: "control_response",
        response: {
          subtype: "error",
          request_id: "models",
          error: "Rejected Bearer test-only-value",
        },
      }),
    );
    expect(snapshot.models).toEqual(fallback);
    expect(warnings).toEqual([expect.stringContaining("Rejected [redacted]")]);
    expect(warnings.join("")).not.toContain("test-only-value");
  });

  it("rejects a signed-out account even when Claude reports a limited list", async () => {
    const { snapshot, warnings } = await probe(async () =>
      response([{ value: "opus" }], { tokenSource: "none", apiProvider: "firstParty" }),
    );
    expect(snapshot.status).toBe("unauthenticated");
    expect(snapshot.models).toEqual(fallback);
    expect(warnings).toEqual([expect.stringContaining("not signed in")]);
  });

  it.each([
    "bad json",
    response([]),
    response([{ value: 123 }]),
    response([{ value: " " }]),
    response([{ value: "opus", supportedEffortLevels: ["unknown"] }]),
  ])("falls back on malformed or empty output %s", async (output) => {
    const { snapshot, warnings } = await probe(async () => output);
    expect(snapshot.models).toEqual(fallback);
    expect(warnings).toHaveLength(1);
  });
});
