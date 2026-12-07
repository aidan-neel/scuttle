import { afterEach, describe, expect, it } from "bun:test";
import { DEFAULT_CLOUD_URL } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { defaultServerConfig } from "../../src/config.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import {
  call,
  json,
  makeFakeCloud,
  readCloudFile,
  runCloudApp,
  SESSION_TOKEN,
  signIn,
} from "./cloudHarness.ts";

const dirs = useTempDirs();

describe("session issuer", () => {
  it("drops a session from another cloud after a restart and never sends it the bearer", async () => {
    const dataDir = dirs.make("scuttle-cloud-");

    await runCloudApp({ dataDir, fake: makeFakeCloud() }, () => Effect.asVoid(signIn));
    expect(readCloudFile(dataDir)).toContain(SESSION_TOKEN);

    const moved = makeFakeCloud(() => json({ environments: [] }));
    await runCloudApp({ dataDir, fake: moved, cloudUrl: "https://other.test" }, () =>
      Effect.gen(function* () {
        const status = yield* call("GET", "/api/cloud/status");
        expect(status.body).toMatchObject({
          cloudUrl: "https://other.test",
          account: { kind: "signed-out" },
        });

        const environments = yield* call("GET", "/api/cloud/environments");
        expect(environments.status).toBe(401);

        const out = yield* call("POST", "/api/cloud/signout");
        expect(out.status).toBe(204);
      }),
    );

    expect(moved.calls.filter((entry) => entry.authorization !== null)).toEqual([]);
    expect(readCloudFile(dataDir)).not.toContain(SESSION_TOKEN);
  });
});

describe("SCUTTLE_CONNECT_URL and SCUTTLE_CLOUD_URL", () => {
  const originalConnect = process.env.SCUTTLE_CONNECT_URL;
  const originalCloud = process.env.SCUTTLE_CLOUD_URL;

  afterEach(() => {
    if (originalConnect === undefined) delete process.env.SCUTTLE_CONNECT_URL;
    else process.env.SCUTTLE_CONNECT_URL = originalConnect;
    if (originalCloud === undefined) delete process.env.SCUTTLE_CLOUD_URL;
    else process.env.SCUTTLE_CLOUD_URL = originalCloud;
  });

  it("prefers SCUTTLE_CONNECT_URL over SCUTTLE_CLOUD_URL and falls back cleanly", () => {
    process.env.SCUTTLE_CONNECT_URL = "https://connect.example/";
    process.env.SCUTTLE_CLOUD_URL = "https://legacy.example/";
    expect(defaultServerConfig({ dbPath: ":memory:" }).cloud).toMatchObject({
      url: "https://connect.example",
      urlRejectedBy: null,
    });

    delete process.env.SCUTTLE_CONNECT_URL;
    expect(defaultServerConfig({ dbPath: ":memory:" }).cloud).toMatchObject({
      url: "https://legacy.example",
      urlRejectedBy: null,
    });
  });

  it("falls back to the default for a remote http URL, and keeps that through re-resolution", () => {
    delete process.env.SCUTTLE_CLOUD_URL;
    process.env.SCUTTLE_CONNECT_URL = "http://user:secret@connect.example";
    const config = defaultServerConfig({ dbPath: ":memory:" });
    expect(config.cloud).toMatchObject({
      url: DEFAULT_CLOUD_URL,
      urlRejectedBy: "SCUTTLE_CONNECT_URL",
    });

    delete process.env.SCUTTLE_CONNECT_URL;
    expect(defaultServerConfig(config).cloud).toMatchObject({
      url: DEFAULT_CLOUD_URL,
      urlRejectedBy: "SCUTTLE_CONNECT_URL",
    });
  });

  it("normalizes an https URL and a loopback http URL", () => {
    delete process.env.SCUTTLE_CLOUD_URL;
    process.env.SCUTTLE_CONNECT_URL = "https://self.example/";
    expect(defaultServerConfig({ dbPath: ":memory:" }).cloud).toMatchObject({
      url: "https://self.example",
      urlRejectedBy: null,
    });

    process.env.SCUTTLE_CONNECT_URL = "http://127.0.0.1:8787";
    expect(defaultServerConfig({ dbPath: ":memory:" }).cloud.url).toBe("http://127.0.0.1:8787");
  });

  for (const envVar of ["SCUTTLE_CONNECT_URL", "SCUTTLE_CLOUD_URL"] as const) {
    it(`logs one warning line naming ${envVar} and the fallback URL when rejected`, async () => {
      const lines: string[] = [];
      const log = console.log;
      console.log = (...args: unknown[]) => void lines.push(args.map(String).join(" "));

      try {
        await runCloudApp(
          {
            dataDir: dirs.make("scuttle-cloud-"),
            fake: makeFakeCloud(),
            cloudUrl: DEFAULT_CLOUD_URL,
            cloudUrlRejectedBy: envVar,
          },
          () => Effect.void,
        );
      } finally {
        console.log = log;
      }

      const warnings = lines.filter((line) => line.includes(envVar));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(DEFAULT_CLOUD_URL);
    });
  }
});
