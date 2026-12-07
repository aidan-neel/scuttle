import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { AuthMeResponse } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { readCloudConfig } from "../src/config.ts";
import { type CloudHarness, bootCloud } from "./support/cloudHarness.ts";

let cloud: CloudHarness;

afterEach(async () => {
  await cloud.stop();
});

const PEPPER = "p".repeat(40);

const meOf = async (login: string) => {
  const { sessionToken } = await cloud.signIn(login);
  const me = await cloud.json(AuthMeResponse, "/v1/auth/me", { token: sessionToken });

  return me.body;
};

const event = (accountHash: string, installId = "0f8fad5b-d9cb-469f-a165-70867728950e") => ({
  eventType: "app_started",
  installId,
  appVersion: "0.2.0",
  osPlatform: "darwin",
  isDesktop: true,
  timestamp: "2026-12-01T12:00:00.000Z",
  accountHash,
});

const activeAccounts = async (window: string): Promise<number> => {
  const metrics = await (await cloud.call("/metrics")).text();
  const line = metrics
    .split("\n")
    .find((l) => l.startsWith(`scuttle_active_accounts{window="${window}"}`));

  return Number(line?.split(" ")[1]);
};

describe("account hash", () => {
  test("is stable per user, differs between users, and hides the user id", async () => {
    cloud = await bootCloud();

    const first = await meOf("alice");
    const again = await meOf("alice");
    const other = await meOf("bob");

    expect(first.accountHash).toMatch(/^[0-9a-f]{64}$/);
    expect(again.accountHash).toBe(first.accountHash);
    expect(other.accountHash).not.toBe(first.accountHash);
    expect(first.accountHash).not.toContain(first.user.id.replace("usr_", ""));
  });

  test("equals HMAC-SHA256 of the user id under a configured pepper", async () => {
    cloud = await bootCloud({ SCUTTLE_TELEMETRY_PEPPER: PEPPER });

    const me = await meOf("alice");

    expect(me.accountHash).toBe(createHmac("sha256", PEPPER).update(me.user.id).digest("hex"));
  });

  test("rejects a pepper shorter than 32 characters", async () => {
    const result = Effect.runPromise(readCloudConfig({ SCUTTLE_TELEMETRY_PEPPER: "short" }));

    await expect(result).rejects.toThrow("at least 32 characters");
  });
});

describe("active accounts metric", () => {
  test("counts distinct account hashes per window and never prints one", async () => {
    cloud = await bootCloud();
    const a = "a".repeat(64);
    const b = "b".repeat(64);

    const response = await cloud.call("/v1/telemetry/events", {
      body: { events: [event(a), event(a), event(b)] },
    });
    const metrics = await (await cloud.call("/metrics")).text();

    expect(response.status).toBe(202);
    expect(await activeAccounts("24h")).toBe(2);
    expect(await activeAccounts("30d")).toBe(2);
    expect(metrics).not.toContain(a);
    expect(metrics).not.toContain(b);
  });

  test("ages hashes out of the 24h window and prunes them after 31 days", async () => {
    cloud = await bootCloud();
    await cloud.call("/v1/telemetry/events", { body: { events: [event("c".repeat(64))] } });

    cloud.clock.advance(2 * 24 * 60 * 60_000);

    expect(await activeAccounts("24h")).toBe(0);
    expect(await activeAccounts("7d")).toBe(1);

    cloud.clock.advance(32 * 24 * 60 * 60_000);
    await cloud.call("/v1/telemetry/events", { body: { events: [event("d".repeat(64))] } });

    expect(await activeAccounts("30d")).toBe(1);
  });

  test("caps new account hashes per address", async () => {
    cloud = await bootCloud();
    const events = Array.from({ length: 12 }, (_, i) => event(i.toString(16).padStart(64, "0")));

    await cloud.call("/v1/telemetry/events", { body: { events } });

    expect(await activeAccounts("24h")).toBe(10);
  });
});
