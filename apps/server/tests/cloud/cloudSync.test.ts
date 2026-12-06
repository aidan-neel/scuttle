import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import { useTempDirs } from "../support/tempDirs.ts";
import {
  call,
  CLOUD_URL,
  cloudFilePath,
  json,
  makeFakeCloud,
  readCloudFile,
  runCloudApp,
  SESSION_TOKEN,
  signIn,
} from "./cloudHarness.ts";

const dirs = useTempDirs();

const consoleOutput = () => {
  const lines: unknown[][] = [];
  const original = { error: console.error, warn: console.warn };
  console.error = (...args: unknown[]) => void lines.push(args);
  console.warn = (...args: unknown[]) => void lines.push(args);

  return {
    lines,
    restore: () => {
      console.error = original.error;
      console.warn = original.warn;
    },
  };
};

describe("cloud sign-in and state file", () => {
  it("writes cloud-account.json with mode 0600 and drops the token on sign-out", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir, fake }, () =>
      Effect.gen(function* () {
        const signedIn = yield* signIn;
        expect(signedIn.body).toMatchObject({
          status: "signed-in",
          cloud: { account: { kind: "signed-in", user: { login: "ada" } } },
        });

        const file = cloudFilePath(dataDir);
        expect(NodeFS.statSync(file).mode & 0o777).toBe(0o600);
        expect(readCloudFile(dataDir)).toContain(SESSION_TOKEN);
        expect(JSON.stringify(signedIn.body)).not.toContain(SESSION_TOKEN);

        const status = yield* call("GET", "/api/cloud/status");
        expect(JSON.stringify(status.body)).not.toContain(SESSION_TOKEN);

        const out = yield* call("POST", "/api/cloud/signout");
        expect(out.status).toBe(204);
        expect(readCloudFile(dataDir)).not.toContain(SESSION_TOKEN);
        expect(NodeFS.statSync(file).mode & 0o777).toBe(0o600);
        expect(fake.calls.at(-1)).toMatchObject({
          url: `${CLOUD_URL}/v1/auth/logout`,
          authorization: `Bearer ${SESSION_TOKEN}`,
        });
      }),
    );
  });

  it("starts signed out and rejects a poll when no sign-in is in progress", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        const status = yield* call("GET", "/api/cloud/status");
        expect(status.body).toMatchObject({
          cloudUrl: CLOUD_URL,
          account: { kind: "signed-out" },
          telemetry: { enabled: true, blockedBy: null },
        });

        const poll = yield* call("POST", "/api/cloud/signin/poll");
        expect(poll.status).toBe(400);
        expect(fake.calls).toHaveLength(0);
      }),
    );
  });

  it("recovers from a corrupt state file signed out, with telemetry off", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    NodeFS.writeFileSync(cloudFilePath(dataDir), "{not json");

    await runCloudApp({ dataDir, fake: makeFakeCloud() }, () =>
      Effect.gen(function* () {
        const status = yield* call("GET", "/api/cloud/status");
        expect(status.body).toMatchObject({
          account: { kind: "signed-out" },
          telemetry: { enabled: false, blockedBy: null },
        });
      }),
    );
  });

  it("leaves a CLI cloud.json in the same folder alone", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    const cliCreds = JSON.stringify({ server: "https://cloud.test", machineToken: "mt_cli" });
    NodeFS.writeFileSync(NodePath.join(dataDir, "cloud.json"), cliCreds);

    await runCloudApp({ dataDir, fake: makeFakeCloud() }, () =>
      Effect.gen(function* () {
        yield* signIn;
        const status = yield* call("GET", "/api/cloud/status");
        expect(status.body).toMatchObject({ telemetry: { enabled: true } });
      }),
    );

    expect(NodeFS.readFileSync(NodePath.join(dataDir, "cloud.json"), "utf8")).toBe(cliCreds);
    expect(readCloudFile(dataDir)).toContain(SESSION_TOKEN);
  });
});

describe("cloud URL changes", () => {
  it("signs out of the old host and never sends the old bearer to the new host", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn;
        const changed = yield* call("PUT", "/api/cloud/config", {
          cloudUrl: "https://self-hosted.example/",
        });
        expect(changed.body).toMatchObject({
          cloudUrl: "https://self-hosted.example",
          account: { kind: "signed-out" },
        });

        const logout = fake.calls.find((entry) => entry.url === `${CLOUD_URL}/v1/auth/logout`);
        expect(logout?.authorization).toBe(`Bearer ${SESSION_TOKEN}`);

        const environments = yield* call("GET", "/api/cloud/environments");
        expect(environments.status).toBe(401);

        const newHostCalls = fake.calls.filter((entry) =>
          entry.url.startsWith("https://self-hosted.example"),
        );
        expect(newHostCalls.filter((entry) => entry.authorization !== null)).toHaveLength(0);
      }),
    );
  });

  it("rejects plain http for a remote host and accepts it for localhost", async () => {
    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake: makeFakeCloud() }, () =>
      Effect.gen(function* () {
        const remote = yield* call("PUT", "/api/cloud/config", {
          cloudUrl: "http://cloud.example",
        });
        expect(remote.status).toBe(400);

        const garbage = yield* call("PUT", "/api/cloud/config", { cloudUrl: "not a url" });
        expect(garbage.status).toBe(400);

        const local = yield* call("PUT", "/api/cloud/config", {
          cloudUrl: "http://localhost:8787/",
        });
        expect(local.body).toMatchObject({ cloudUrl: "http://localhost:8787" });
      }),
    );
  });
});

describe("cloud routes", () => {
  it("answers 503 and stays silent when the cloud is unreachable", async () => {
    const fake = makeFakeCloud();
    const output = consoleOutput();

    try {
      await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
        Effect.gen(function* () {
          yield* signIn;
          fake.setHandler(() => {
            throw new TypeError("fetch failed");
          });

          const environments = yield* call("GET", "/api/cloud/environments");
          expect(environments.status).toBe(503);
          expect(environments.body).toEqual({
            error: `Scuttle Cloud is unreachable at ${CLOUD_URL}.`,
          });

          const start = yield* call("POST", "/api/cloud/signin/start");
          expect(start.status).toBe(503);

          const sync = yield* call("POST", "/api/cloud/settings/sync", {
            local: {},
            lastKnownVersion: null,
          });
          expect(sync.status).toBe(503);
        }),
      );
    } finally {
      output.restore();
    }

    expect(output.lines).toEqual([]);
  });

  it("clears the local session when the cloud answers 401", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn;
        fake.setHandler(() => json({ error: "expired" }, 401));

        const environments = yield* call("GET", "/api/cloud/environments");
        expect(environments).toEqual({
          status: 401,
          body: { error: "Sign in to Scuttle Cloud first." },
        });

        const status = yield* call("GET", "/api/cloud/status");
        expect(status.body).toMatchObject({ account: { kind: "signed-out" } });
      }),
    );
  });

  it("sends the normalized pairing code with the bearer and rejects bad codes", async () => {
    const fake = makeFakeCloud();
    const environment = {
      id: "env_1",
      name: "box",
      hostname: "box.local",
      os: "linux",
      arch: "x64",
      scuttleVersion: "0.2.0",
      status: "online",
      localServer: "up",
      lastSeenAt: null,
      createdAt: "2026-12-06T00:00:00Z",
    };

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        const signedOut = yield* call("POST", "/api/cloud/pair/approve", { code: "K7QD-3MXH" });
        expect(signedOut.status).toBe(401);

        yield* signIn;
        const bad = yield* call("POST", "/api/cloud/pair/approve", { code: "nope" });
        expect(bad).toEqual({
          status: 400,
          body: { error: "Enter the 8-character code scuttle pair printed, like K7QD-3MXH." },
        });

        fake.setHandler(() => json({ environment }));
        const approved = yield* call("POST", "/api/cloud/pair/approve", {
          code: "k7qd 3mxh",
          name: "Build box",
        });
        expect(approved.status).toBe(200);

        const sent = fake.calls.at(-1);
        expect(sent?.url).toBe(`${CLOUD_URL}/v1/environments/pair/approve`);
        expect(sent?.authorization).toBe(`Bearer ${SESSION_TOKEN}`);
        expect(JSON.parse(sent?.body ?? "{}")).toEqual({ code: "K7QD-3MXH", name: "Build box" });
      }),
    );
  });

  it("lists and removes environments with the bearer", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn;
        fake.setHandler((entry) =>
          entry.method === "DELETE"
            ? new Response(null, { status: 204 })
            : json({ environments: [] }),
        );

        const list = yield* call("GET", "/api/cloud/environments");
        expect(list.body).toEqual({ environments: [] });

        const removed = yield* call("DELETE", "/api/cloud/environments/env%201");
        expect(removed.status).toBe(204);
        expect(fake.calls.at(-1)).toMatchObject({
          url: `${CLOUD_URL}/v1/environments/env%201`,
          authorization: `Bearer ${SESSION_TOKEN}`,
        });
      }),
    );
  });

  it("deletes the account then clears the session and sync state", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir, fake }, () =>
      Effect.gen(function* () {
        yield* signIn;
        const removed = yield* call("DELETE", "/api/cloud/account");
        expect(removed.status).toBe(204);
        expect(readCloudFile(dataDir)).not.toContain(SESSION_TOKEN);
        expect(fake.calls.at(-1)?.method).toBe("DELETE");
      }),
    );
  });
});

describe("settings sync route", () => {
  const remote = (version: number, settings: object) =>
    json({ version, settings, updatedAt: "2026-12-05T00:00:00Z" });

  it("pulls, pushes, resolves a 409 by pulling, and records the version", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn;

        fake.setHandler(() => remote(4, { theme: "light" }));
        const pulled = yield* call("POST", "/api/cloud/settings/sync", {
          local: { theme: "dark" },
          lastKnownVersion: 2,
        });
        expect(pulled.body).toMatchObject({ action: "pulled", snapshot: { version: 4 } });

        fake.setHandler((entry) =>
          entry.method === "PUT" ? remote(5, { theme: "dark" }) : remote(4, { theme: "light" }),
        );
        const pushed = yield* call("POST", "/api/cloud/settings/sync", {
          local: { theme: "dark" },
          lastKnownVersion: 4,
        });
        expect(pushed.body).toMatchObject({ action: "pushed", snapshot: { version: 5 } });
        const put = fake.calls.find((entry) => entry.method === "PUT");
        expect(JSON.parse(put?.body ?? "{}")).toEqual({
          baseVersion: 4,
          settings: { theme: "dark" },
        });

        fake.setHandler((entry) =>
          entry.method === "PUT"
            ? json(
                {
                  error: "Settings changed on another device.",
                  current: {
                    version: 6,
                    settings: { theme: "paper" },
                    updatedAt: "2026-12-06T00:00:00Z",
                  },
                },
                409,
              )
            : remote(5, { theme: "light" }),
        );
        const conflict = yield* call("POST", "/api/cloud/settings/sync", {
          local: { theme: "dark" },
          lastKnownVersion: 5,
        });
        expect(conflict.body).toMatchObject({ action: "pulled", snapshot: { version: 6 } });

        const status = yield* call("GET", "/api/cloud/status");
        expect(status.body).toMatchObject({ sync: { version: 6 } });
      }),
    );
  });

  it("rejects a setting outside the synced list before any request leaves", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn;
        const before = fake.calls.length;
        const response = yield* call("POST", "/api/cloud/settings/sync", {
          local: { theme: "dark", apiKey: "sk-secret" },
          lastKnownVersion: null,
        });

        expect(response.status).toBe(400);
        expect(fake.calls).toHaveLength(before);
      }),
    );
  });
});
