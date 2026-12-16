import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  type GlobalModelStackSyncSnapshot,
  type ModelSelection,
  normalizeModelTierConfig,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { ModelStackSyncService } from "../../src/cloud/ModelStackSyncService.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import {
  applySyncedGlobalModelStack,
  ModelTierService,
  readGlobalModelStackSnapshot,
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import {
  CLOUD_URL,
  json,
  makeFakeCloud,
  runCloudApp,
  SESSION_TOKEN,
  signIn,
  standardHandler,
} from "./cloudHarness.ts";

const dirs = useTempDirs();

const model = (slug: string, provider = "opencode"): ModelSelection => ({
  providerId: ProviderId.make(provider),
  providerKind: provider === "codex" ? "codex" : "opencode",
  model: slug,
});

const deepseek = model("deepseek-v4.1-flash");
const astra = model("gpt-6.3-astra", "codex");
const fable = model("fable-5.2");

const envEntry = (id: string, name: string, status: "online" | "offline") => ({
  id,
  name,
  hostname: `${id}.local`,
  os: "linux",
  arch: "x64",
  scuttleVersion: "0.2.0",
  status,
  localServer: status === "online" ? "up" : "down",
  relayConnected: status === "online",
  lastSeenAt: "2026-12-16T07:00:00.000Z",
  createdAt: "2026-12-01T00:00:00.000Z",
});

describe("simplified model stack normalization and sync", () => {
  it("normalizes legacy tier keys into medium, high, and ultra", () => {
    expect(
      normalizeModelTierConfig({
        nano: deepseek,
        coding: astra,
        max: fable,
      }),
    ).toEqual({
      medium: deepseek,
      high: astra,
      ultra: fable,
    });
  });

  it("applies synced snapshots only when updatedAt is strictly newer", () => {
    const db = new Database(":memory:");
    applyScuttleMigrations(db);

    writeModelStackEnabled(db, true, "2026-12-16T08:00:00.000Z");
    writeModelTierScope(db, { kind: "global" }, { medium: deepseek }, "2026-12-16T08:00:00.000Z");

    const stale = applySyncedGlobalModelStack(db, {
      enabled: false,
      global: { high: astra },
      updatedAt: "2026-12-16T07:59:59.000Z",
    });
    expect(stale.applied).toBe(false);
    expect(stale.modelTiers.enabled).toBe(true);
    expect(stale.modelTiers.global).toEqual({ medium: deepseek });

    const newer = applySyncedGlobalModelStack(db, {
      enabled: true,
      global: { medium: deepseek, high: astra, ultra: fable },
      updatedAt: "2026-12-16T08:05:00.000Z",
    });
    expect(newer.applied).toBe(true);
    expect(newer.modelTiers.global).toEqual({ medium: deepseek, high: astra, ultra: fable });
    expect(readGlobalModelStackSnapshot(db).updatedAt).toBe("2026-12-16T08:05:00.000Z");
    db.close();
  });

  it("pushes global model stack changes to online peer environments and skips self/offline", async () => {
    const dataDir = dirs.make("scuttle-stack-sync-");
    NodeFS.writeFileSync(
      NodePath.join(dataDir, "cloud.json"),
      JSON.stringify({
        environmentId: "env_self",
        environmentName: "Laptop",
        machineToken: "tok_machine_1234567890",
        server: CLOUD_URL,
      }),
    );

    const pushed: Array<{ url: string; body: unknown }> = [];
    const fake = makeFakeCloud((call) => {
      const path = new URL(call.url).pathname;
      if (path === "/v1/environments") {
        return json({
          environments: [
            envEntry("env_self", "Laptop", "online"),
            envEntry("env_vps", "VPS", "online"),
            envEntry("env_mini", "Mac mini", "online"),
            envEntry("env_off", "Offline box", "offline"),
          ],
        });
      }
      if (path === "/v1/environments/env_vps/proxy/api/model-tiers/sync") {
        pushed.push({ url: call.url, body: JSON.parse(call.body ?? "null") });
        return json({ applied: true });
      }
      if (path === "/v1/environments/env_mini/proxy/api/model-tiers/sync") {
        return new Response("Not found", { status: 404 });
      }
      if (
        path === "/v1/environments/env_mini/proxy/api/model-tiers/enabled" ||
        path === "/v1/environments/env_mini/proxy/api/model-tiers"
      ) {
        pushed.push({ url: call.url, body: JSON.parse(call.body ?? "null") });
        return json({ enabled: true, global: {}, projects: {}, agents: {} });
      }
      return standardHandler(call);
    });

    await runCloudApp({ dataDir, fake }, () =>
      Effect.gen(function* () {
        yield* signIn;
        const tiers = yield* ModelTierService;
        const sync = yield* ModelStackSyncService;

        yield* tiers.setEnabled(true);
        yield* tiers.setScope({ kind: "global" }, { medium: deepseek, high: astra, ultra: fable });

        const report = yield* sync.pushGlobal();
        expect(report).toEqual({ synced: ["VPS", "Mac mini"], failed: [] });
        expect(pushed).toHaveLength(3);
        expect(pushed[0]).toMatchObject({
          url: `${CLOUD_URL}/v1/environments/env_vps/proxy/api/model-tiers/sync`,
          body: {
            enabled: true,
            global: { medium: deepseek, high: astra, ultra: fable },
          },
        });
        expect(pushed[1]?.url).toBe(
          `${CLOUD_URL}/v1/environments/env_mini/proxy/api/model-tiers/enabled`,
        );
        expect(pushed[2]?.url).toBe(`${CLOUD_URL}/v1/environments/env_mini/proxy/api/model-tiers`);
        expect(
          fake.calls.some(
            (entry) => entry.url.includes("env_self") || entry.url.includes("env_off"),
          ),
        ).toBe(false);
        expect(fake.calls.find((entry) => entry.url.includes("env_vps/proxy"))?.authorization).toBe(
          `Bearer ${SESSION_TOKEN}`,
        );
      }),
    );
  });

  it("reconciles by pulling a newer peer snapshot and updating stale peers", async () => {
    const dataDir = dirs.make("scuttle-stack-reconcile-");
    const newest: GlobalModelStackSyncSnapshot = {
      enabled: true,
      global: { medium: deepseek, high: astra, ultra: fable },
      updatedAt: "2026-12-16T09:00:00.000Z",
    };
    const stalePeer: GlobalModelStackSyncSnapshot = {
      enabled: false,
      global: {},
      updatedAt: "2026-12-16T07:00:00.000Z",
    };
    const pushedToStale: Array<GlobalModelStackSyncSnapshot> = [];

    const fake = makeFakeCloud((call) => {
      const path = new URL(call.url).pathname;
      if (path === "/v1/environments") {
        return json({
          environments: [
            envEntry("env_fresh", "Fresh VPS", "online"),
            envEntry("env_stale", "Stale Mini", "online"),
          ],
        });
      }
      if (
        call.method === "GET" &&
        path === "/v1/environments/env_fresh/proxy/api/model-tiers/sync"
      ) {
        return json(newest);
      }
      if (
        call.method === "GET" &&
        path === "/v1/environments/env_stale/proxy/api/model-tiers/sync"
      ) {
        return json(stalePeer);
      }
      if (
        call.method === "PUT" &&
        path === "/v1/environments/env_stale/proxy/api/model-tiers/sync"
      ) {
        pushedToStale.push(JSON.parse(call.body ?? "null") as GlobalModelStackSyncSnapshot);
        return json({ applied: true });
      }
      return standardHandler(call);
    });

    await runCloudApp({ dataDir, fake }, () =>
      Effect.gen(function* () {
        yield* signIn;
        const tiers = yield* ModelTierService;
        const sync = yield* ModelStackSyncService;

        const report = yield* sync.reconcile();
        expect(report).toEqual({ synced: ["Stale Mini"], failed: [] });
        expect(yield* tiers.getAll()).toMatchObject({
          enabled: true,
          global: { medium: deepseek, high: astra, ultra: fable },
        });
        expect(pushedToStale).toEqual([newest]);
      }),
    );
  });
});
