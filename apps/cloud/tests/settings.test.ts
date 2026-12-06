import { afterEach, describe, expect, test } from "bun:test";
import { SettingsConflict, SettingsSnapshot } from "@scuttle/contracts";
import { type CloudHarness, bootCloud, ErrorBody } from "./support/cloudHarness.ts";

let cloud: CloudHarness;

afterEach(async () => {
  await cloud.stop();
});

describe("settings sync", () => {
  test("starts empty at version 0", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");

    const settings = await cloud.json(SettingsSnapshot, "/v1/settings", { token: sessionToken });

    expect(settings.body).toEqual({ version: 0, settings: {}, updatedAt: null });
  });

  test("saves on the current version and answers 409 with the current snapshot on a stale one", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");

    const saved = await cloud.json(SettingsSnapshot, "/v1/settings", {
      method: "PUT",
      body: { baseVersion: 0, settings: { theme: "dusk" } },
      token: sessionToken,
    });
    const stale = await cloud.json(SettingsConflict, "/v1/settings", {
      method: "PUT",
      body: { baseVersion: 0, settings: { theme: "light" } },
      token: sessionToken,
    });
    const read = await cloud.json(SettingsSnapshot, "/v1/settings", { token: sessionToken });

    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ version: 1, settings: { theme: "dusk" } });
    expect(stale.status).toBe(409);
    expect(stale.body.current).toMatchObject({ version: 1, settings: { theme: "dusk" } });
    expect(stale.body.error).toContain("version 1");
    expect(read.body).toMatchObject({ version: 1, settings: { theme: "dusk" } });
  });

  test("rejects a key outside the synced allow-list, such as an API key", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");

    const rejected = await cloud.json(ErrorBody, "/v1/settings", {
      method: "PUT",
      body: { baseVersion: 0, settings: { theme: "dusk", apiKey: "sk-live-123" } },
      token: sessionToken,
    });
    const read = await cloud.json(SettingsSnapshot, "/v1/settings", { token: sessionToken });

    expect(rejected.status).toBe(400);
    expect(rejected.body.error).toContain("apiKey");
    expect(read.body.version).toBe(0);
  });

  test("keeps each user's settings private", async () => {
    cloud = await bootCloud();
    const alice = await cloud.signIn("alice");
    const bob = await cloud.signIn("bob");
    await cloud.call("/v1/settings", {
      method: "PUT",
      body: { baseVersion: 0, settings: { theme: "dusk" } },
      token: alice.sessionToken,
    });

    const bobRead = await cloud.json(SettingsSnapshot, "/v1/settings", { token: bob.sessionToken });
    const anonymous = await cloud.call("/v1/settings");

    expect(bobRead.body).toEqual({ version: 0, settings: {}, updatedAt: null });
    expect(anonymous.status).toBe(401);
  });

  test("rejects a JSON body over 32 KiB with 413", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");

    const oversized = await cloud.call("/v1/settings", {
      method: "PUT",
      body: { baseVersion: 0, settings: { favoriteModels: ["m".repeat(33 * 1024)] } },
      token: sessionToken,
    });

    expect(oversized.status).toBe(413);
  });
});
