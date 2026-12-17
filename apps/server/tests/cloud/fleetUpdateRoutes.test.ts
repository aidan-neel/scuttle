import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import type { CommandRunner } from "../../src/services/updateHelpers.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import {
  call,
  CLOUD_URL,
  json,
  makeFakeCloud,
  runCloudApp,
  SESSION_TOKEN,
  signIn,
  standardHandler,
} from "./cloudHarness.ts";

const dirs = useTempDirs();

const notGit: CommandRunner = async () => ({ ok: false, exitCode: 128, stdout: "", stderr: "" });

const offlineFetch: typeof fetch = Object.assign(
  async () => new Response("not found", { status: 404 }),
  { preconnect: () => {} },
);

const LINKED = {
  name: "box",
  hostname: "box.local",
  os: "linux",
  arch: "x64",
  scuttleVersion: "0.0.1",
  status: "online",
  localServer: "up",
  lastSeenAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
};

describe("fleet update routes", () => {
  it("reports signed-out before sign-in", async () => {
    const fake = makeFakeCloud();

    await runCloudApp(
      {
        dataDir: dirs.make("scuttle-fleet-"),
        fake,
        updateOptions: {
          repoRoot: dirs.make("scuttle-fleet-repo-"),
          runner: notGit,
          fetchFn: offlineFetch,
        },
      },
      () =>
        Effect.gen(function* () {
          const fleet = yield* call("GET", "/api/updates/fleet");
          expect(fleet.status).toBe(200);
          expect(fleet.body).toMatchObject({ installApp: false, remote: { kind: "signed-out" } });
        }),
    );
  });

  it("requests an update on a linked machine that runs an older Scuttle", async () => {
    const fake = makeFakeCloud();

    await runCloudApp(
      {
        dataDir: dirs.make("scuttle-fleet-"),
        fake,
        updateOptions: {
          repoRoot: dirs.make("scuttle-fleet-repo-"),
          runner: notGit,
          fetchFn: offlineFetch,
        },
      },
      () =>
        Effect.gen(function* () {
          yield* signIn;
          fake.setHandler((entry) => {
            const { pathname } = new URL(entry.url);
            if (pathname === "/v1/environments") {
              return json({ environments: [{ ...LINKED, id: "env_old" }] });
            }
            if (pathname === "/v1/environments/env_old/updates") {
              return json({ request: { id: "req-1", requestedAt: "2026-12-10T00:00:00.000Z" } });
            }

            return standardHandler(entry);
          });

          const result = yield* call("POST", "/api/updates/everywhere", {});
          expect(result.status).toBe(200);
          expect(result.body).toMatchObject({ remote: { kind: "ready" } });
          expect(fake.calls).toContainEqual({
            url: `${CLOUD_URL}/v1/environments/env_old/updates`,
            method: "POST",
            authorization: `Bearer ${SESSION_TOKEN}`,
            body: null,
          });
        }),
    );
  });

  it("requests an update on one named linked machine", async () => {
    const fake = makeFakeCloud();

    await runCloudApp(
      {
        dataDir: dirs.make("scuttle-fleet-"),
        fake,
        updateOptions: {
          repoRoot: dirs.make("scuttle-fleet-repo-"),
          runner: notGit,
          fetchFn: offlineFetch,
        },
      },
      () =>
        Effect.gen(function* () {
          yield* signIn;
          fake.setHandler((entry) => {
            const { pathname } = new URL(entry.url);
            if (pathname === "/v1/environments") {
              return json({ environments: [{ ...LINKED, id: "env_old" }] });
            }
            if (pathname === "/v1/environments/env_old/updates") {
              return json({ request: { id: "req-1", requestedAt: "2026-12-10T00:00:00.000Z" } });
            }

            return standardHandler(entry);
          });

          const result = yield* call("POST", "/api/updates/environments/env_old", {});
          expect(result.status).toBe(200);
          expect(result.body).toMatchObject({ remote: { kind: "ready" } });
          expect(fake.calls).toContainEqual({
            url: `${CLOUD_URL}/v1/environments/env_old/updates`,
            method: "POST",
            authorization: `Bearer ${SESSION_TOKEN}`,
            body: null,
          });
        }),
    );
  });

  it("rejects a malformed or unsupported environment id", async () => {
    const fake = makeFakeCloud();

    await runCloudApp(
      {
        dataDir: dirs.make("scuttle-fleet-"),
        fake,
        updateOptions: {
          repoRoot: dirs.make("scuttle-fleet-repo-"),
          runner: notGit,
          fetchFn: offlineFetch,
        },
      },
      () =>
        Effect.gen(function* () {
          yield* signIn;
          const malformed = yield* call("POST", "/api/updates/environments/%E0%A4%A", {});
          expect(malformed.status).toBe(400);
          const empty = yield* call("POST", "/api/updates/environments/%20", {});
          expect(empty.status).toBe(400);
        }),
    );
  });
});
