import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cloudStatePath } from "../../src/cloud/cloudStateStore.ts";
import { machineCredsPath } from "../../src/cloud/machineCreds.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const dirs = useTempDirs();
const server = "https://connect.invalid";

test("separate desktop profiles never serve the same machine just because the CLI is paired", () => {
  const home = dirs.make("home-");
  const stable = dirs.make("stable-");
  const dev = dirs.make("dev-");
  const shared = join(home, ".scuttle", "cloud.json");
  expect(machineCredsPath({}, undefined, home)).toBe(shared);
  expect(machineCredsPath({}, stable, home)).toBe(join(stable, "cloud.json"));
  expect(machineCredsPath({}, dev, home)).toBe(join(dev, "cloud.json"));
  expect(machineCredsPath({ SCUTTLE_HOME: home }, dev, home)).toBe(join(home, "cloud.json"));
  expect(machineCredsPath({ NODE_ENV: "test" }, dev, home)).toBeNull();
});

test("a desktop keeps its earlier automatic pairing without claiming a replacement", () => {
  const home = dirs.make("home-");
  const data = dirs.make("desktop-");
  const shared = join(home, ".scuttle", "cloud.json");
  const credentials = {
    environmentId: "env_1",
    environmentName: "PC",
    server,
    machineToken: "fixture",
  };
  const record = {
    autoPair: { server, accountId: "user", environmentId: "env_1" },
    sync: { enabled: true, version: null, lastSyncedAt: null },
    telemetry: { enabled: false },
    install: { id: "install", createdAt: "2026-01-01" },
  };
  writeFileSync(cloudStatePath(data), JSON.stringify(record));
  mkdirSync(join(home, ".scuttle"));
  writeFileSync(shared, JSON.stringify(credentials));
  expect(machineCredsPath({}, data, home)).toBe(shared);

  writeFileSync(shared, JSON.stringify({ ...credentials, environmentId: "env_2" }));
  expect(machineCredsPath({}, data, home)).toBe(join(data, "cloud.json"));

  writeFileSync(shared, JSON.stringify(credentials));
  writeFileSync(join(data, "cloud.json"), "unreadable");
  expect(machineCredsPath({}, data, home)).toBe(join(data, "cloud.json"));
});
