import { describe, expect, it, spyOn } from "bun:test";
import {
  BuiltInAgentModelRole,
  EnvironmentCapabilities,
  ProviderSnapshot,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { makeAppLayer } from "../../src/server.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import { apiRequest, runApp } from "../support/appRun.ts";

const decodeCapabilities = Schema.decodeUnknownSync(EnvironmentCapabilities);
const decodeSnapshot = Schema.decodeUnknownSync(ProviderSnapshot);

const TIMESTAMP = "2026-12-16T00:00:00.000Z";

const claude = decodeSnapshot({
  id: "claude",
  kind: "claude",
  name: "Claude Code",
  enabled: true,
  status: "ready",
  binaryPath: "/usr/local/bin/claude",
  resolvedPath: "/opt/secret/bin/claude",
  launchArgs: "--verbose --token secret-flag",
  homePath: "/home/private/.claude",
  shadowHomePath: "/home/private/.scuttle/shadow/claude",
  env: { ANTHROPIC_API_KEY: "secret-env-value" },
  defaultModel: "claude-sonnet-5-5",
  models: [
    {
      slug: "claude-opus-5-5",
      name: "Claude Opus 5.5",
      efforts: ["high"],
    },
    {
      slug: "claude-sonnet-5-5",
      name: "Claude Sonnet 5.5",
      isDefault: true,
      efforts: ["medium", "high"],
    },
  ],
  checkedAt: TIMESTAMP,
});

const antigravity = decodeSnapshot({
  id: "antigravity",
  kind: "antigravity",
  name: "Antigravity",
  enabled: true,
  status: "ready",
  binaryPath: "/usr/local/bin/agy",
  launchArgs: "--safe",
  homePath: "/home/private/.agy",
  env: { GOOGLE_API_KEY: "secret-google-value" },
  models: [{ slug: "gemini-4-carbon", name: "Gemini 4 Carbon", efforts: ["high"] }],
  checkedAt: TIMESTAMP,
});

const appLayer = () => makeAppLayer({ dbPath: ":memory:", seedCwdProject: false });

const getCapabilities = (query = "") =>
  Effect.gen(function* () {
    const providers = yield* ProviderService.ProviderService;
    spyOn(providers, "listSnapshots").mockReturnValue(Effect.succeed([claude, antigravity]));
    const response = yield* apiRequest("GET", `/api/capabilities${query}`);
    if (response === null) throw new Error("No response from capabilities route.");
    const raw: unknown = yield* Effect.promise(() => response.json());
    return { status: response.status, raw };
  });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const providerById = (
  providers: ReadonlyArray<unknown>,
  id: string,
): Record<string, unknown> | undefined =>
  providers.find(
    (provider): provider is Record<string, unknown> => isRecord(provider) && provider.id === id,
  );

const findRecord = (values: ReadonlyArray<unknown> | undefined, id: string) =>
  values?.find((value): value is Record<string, unknown> => isRecord(value) && value.id === id);

describe("GET /api/capabilities", () => {
  it("returns protocol metadata, features, roles, and strips host-local fields", async () => {
    await runApp(
      () =>
        Effect.gen(function* () {
          const { status, raw } = yield* getCapabilities("?includeUnavailable=1");
          expect(status).toBe(200);
          const body = decodeCapabilities(raw);
          expect(body.protocolVersion).toBe(1);
          expect(body.serverVersion.length).toBeGreaterThan(0);
          expect(body.features).toEqual([
            "capabilities",
            "project-resolve",
            "orchestrate",
            "delegate",
            "agent-create",
            "handoff",
            "lead-handoff",
            "ws-subscribe",
          ]);
          expect(body.roles).toEqual([...BuiltInAgentModelRole.literals]);
          expect(body.roleModels).toBeDefined();

          const claudeView = providerById(body.providers, "claude");
          if (claudeView === undefined) throw new Error("Missing claude provider.");
          for (const key of [
            "binaryPath",
            "resolvedPath",
            "launchArgs",
            "env",
            "homePath",
            "shadowHomePath",
          ]) {
            expect(claudeView).not.toHaveProperty(key);
          }
          const serialized = JSON.stringify(body);
          expect(serialized).not.toContain("/usr/local/bin");
          expect(serialized).not.toContain("/home/private");
          expect(serialized).not.toContain("secret-env-value");
          expect(serialized).not.toContain("secret-google-value");
          expect(serialized).not.toContain("secret-flag");
          expect(serialized).not.toContain("ANTHROPIC_API_KEY");
        }),
      appLayer(),
    );
  });

  it("enforces the Antigravity caller policy from callerProviderKind", async () => {
    await runApp(
      () =>
        Effect.gen(function* () {
          const blocked = yield* getCapabilities("?callerProviderKind=claude");
          expect(blocked.status).toBe(200);
          const blockedBody = decodeCapabilities(blocked.raw);
          expect(providerById(blockedBody.providers, "antigravity")).toBeUndefined();
          const blockedAntigravity = findRecord(blockedBody.unavailableProviders, "antigravity");
          expect(blockedAntigravity?.delegationBlockedReason).toContain(
            "Antigravity Terms of Service",
          );

          const allowed = yield* getCapabilities("?callerProviderKind=antigravity");
          expect(allowed.status).toBe(200);
          const allowedBody = decodeCapabilities(allowed.raw);
          const allowedAntigravity = providerById(allowedBody.providers, "antigravity");
          expect(allowedAntigravity?.delegatable).toBe(true);
          expect(findRecord(allowedBody.unavailableProviders, "antigravity")).toBeUndefined();

          const invalid = yield* getCapabilities("?callerProviderKind=not-a-provider");
          expect(invalid.status).toBe(400);
        }),
      appLayer(),
    );
  });
});
