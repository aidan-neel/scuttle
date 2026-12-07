import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import { strictParseOptions, TelemetryBatch } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { TelemetryService } from "../../src/cloud/TelemetryService.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import {
  ACCOUNT_HASH,
  call,
  cloudFilePath,
  completedTurn,
  json,
  makeFakeCloud,
  rawCall,
  readCloudFile,
  runCloudApp,
  PASSWORD_USER,
  SESSION_TOKEN,
  standardHandler,
} from "./cloudHarness.ts";

const dirs = useTempDirs();

const signInBody = { mode: "sign-in", email: "grace@example.com", password: "hunter2hunter2" };

describe("password sign-in", () => {
  it("stores the session and account hash and returns signed-in status", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir, fake }, () =>
      Effect.gen(function* () {
        const reply = yield* call("POST", "/api/cloud/signin/password", signInBody);
        expect(reply.status).toBe(200);
        expect(reply.body).toMatchObject({
          account: { kind: "signed-in", user: { email: "grace@example.com", provider: "email" } },
        });

        const login = fake.calls.find((entry) => entry.url.endsWith("/v1/auth/password/login"));
        expect(JSON.parse(login?.body ?? "null")).toEqual({
          email: "grace@example.com",
          password: "hunter2hunter2",
        });
        expect(login?.authorization).toBeNull();

        const me = fake.calls.find((entry) => entry.url.endsWith("/v1/auth/me"));
        expect(me?.authorization).toBe(`Bearer ${SESSION_TOKEN}`);
      }),
    );

    expect(readCloudFile(dataDir)).toContain(ACCOUNT_HASH);
  });

  it("revokes the previous cloud session when a new sign-in replaces it", async () => {
    const fake = makeFakeCloud();
    const nextToken = "session-token-fedcba9876543210";

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* call("POST", "/api/cloud/signin/password", signInBody);
        fake.setHandler((entry) =>
          entry.url.endsWith("/v1/auth/password/login")
            ? json({ sessionToken: nextToken, user: PASSWORD_USER })
            : standardHandler(entry),
        );
        yield* call("POST", "/api/cloud/signin/password", signInBody);

        const logouts = fake.calls.filter((entry) => entry.url.endsWith("/v1/auth/logout"));
        expect(logouts.map((entry) => entry.authorization)).toEqual([`Bearer ${SESSION_TOKEN}`]);
      }),
    );
  });

  it("signs up with only the allowed fields", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        const reply = yield* call("POST", "/api/cloud/signin/password", {
          mode: "sign-up",
          email: "grace@example.com",
          password: "hunter2hunter2",
          name: "Grace",
        });
        expect(reply.body).toMatchObject({ account: { kind: "signed-in" } });

        const signup = fake.calls.find((entry) => entry.url.endsWith("/v1/auth/password/signup"));
        expect(JSON.parse(signup?.body ?? "null")).toEqual({
          email: "grace@example.com",
          password: "hunter2hunter2",
          name: "Grace",
        });
      }),
    );
  });

  it("still signs in when the account hash cannot be fetched", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    const fake = makeFakeCloud((entry) =>
      entry.url.endsWith("/v1/auth/me") ? json({ error: "boom" }, 500) : standardHandler(entry),
    );

    await runCloudApp({ dataDir, fake }, () =>
      Effect.gen(function* () {
        const reply = yield* call("POST", "/api/cloud/signin/password", signInBody);
        expect(reply.body).toMatchObject({ account: { kind: "signed-in" } });
      }),
    );

    expect(JSON.parse(readCloudFile(dataDir)).session.accountHash).toBeNull();
  });

  it("surfaces a wrong password as 401 with the cloud message and stores no session", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    const fake = makeFakeCloud((entry) =>
      entry.url.includes("/v1/auth/password/")
        ? json({ error: "Email or password is incorrect." }, 401)
        : standardHandler(entry),
    );

    await runCloudApp({ dataDir, fake }, () =>
      Effect.gen(function* () {
        const reply = yield* call("POST", "/api/cloud/signin/password", signInBody);
        expect(reply.status).toBe(401);
        expect(reply.body).toEqual({ error: "Email or password is incorrect." });

        const status = yield* call("GET", "/api/cloud/status");
        expect(status.body).toMatchObject({ account: { kind: "signed-out" } });
      }),
    );

    expect(NodeFS.existsSync(cloudFilePath(dataDir)) ? readCloudFile(dataDir) : "").not.toContain(
      SESSION_TOKEN,
    );
  });

  it("passes a duplicate sign-up through as 409", async () => {
    const fake = makeFakeCloud((entry) =>
      entry.url.includes("/v1/auth/password/")
        ? json({ error: "An account with that email already exists." }, 409)
        : standardHandler(entry),
    );

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        const reply = yield* call("POST", "/api/cloud/signin/password", {
          ...signInBody,
          mode: "sign-up",
        });
        expect(reply.status).toBe(409);
        expect(reply.body).toEqual({ error: "An account with that email already exists." });
      }),
    );
  });

  it("rejects unknown keys, a bad email and a non-JSON body before calling the cloud", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        const extra = yield* call("POST", "/api/cloud/signin/password", {
          ...signInBody,
          admin: true,
        });
        expect(extra.status).toBe(400);

        const bad = yield* call("POST", "/api/cloud/signin/password", {
          ...signInBody,
          email: "nope",
        });
        expect(bad.status).toBe(400);

        const text = yield* rawCall("POST", "/api/cloud/signin/password", {
          headers: { "content-type": "text/plain" },
          body: JSON.stringify(signInBody),
        });
        expect(text.status).toBe(415);
        expect(fake.calls).toHaveLength(0);
      }),
    );
  });

  it("leaves /api/cloud/config unhandled", async () => {
    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake: makeFakeCloud() }, () =>
      Effect.gen(function* () {
        const reply = yield* call("PUT", "/api/cloud/config", { cloudUrl: "https://x.example" });
        expect(reply.body).toBeNull();
      }),
    );
  });
});

describe("startup account hash", () => {
  it("fills in a missing hash for a stored session without blocking boot", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    const fake = makeFakeCloud();
    await runCloudApp({ dataDir, fake }, () =>
      call("POST", "/api/cloud/signin/password", signInBody),
    );
    const stored = JSON.parse(readCloudFile(dataDir));
    delete stored.session.accountHash;
    NodeFS.writeFileSync(cloudFilePath(dataDir), JSON.stringify(stored));

    await runCloudApp({ dataDir, fake }, () =>
      Effect.gen(function* () {
        for (let i = 0; i < 50 && !readCloudFile(dataDir).includes(ACCOUNT_HASH); i++) {
          yield* Effect.sleep("10 millis");
        }
        expect(readCloudFile(dataDir)).toContain(ACCOUNT_HASH);
      }),
    );
  });
});

describe("settings sync toggle", () => {
  it("starts with sync off for an old state file and drops its cloudUrl key", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    NodeFS.writeFileSync(
      cloudFilePath(dataDir),
      JSON.stringify({
        cloudUrl: "https://old.example",
        sync: { version: 3, lastSyncedAt: null },
        telemetry: { enabled: true },
        install: { id: "install-1", createdAt: new Date().toISOString() },
      }),
    );

    await runCloudApp({ dataDir, fake: makeFakeCloud() }, () =>
      Effect.gen(function* () {
        const status = yield* call("GET", "/api/cloud/status");
        expect(status.body).toMatchObject({
          cloudUrl: "https://cloud.test",
          sync: { enabled: false, version: 3 },
        });
      }),
    );
  });

  it("persists across a restart and refuses settings sync while off", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir, fake }, () =>
      Effect.gen(function* () {
        yield* call("POST", "/api/cloud/signin/password", signInBody);
        const off = yield* call("PUT", "/api/cloud/sync", { enabled: false });
        expect(off.body).toMatchObject({ sync: { enabled: false } });

        const before = fake.calls.length;
        const sync = yield* call("POST", "/api/cloud/settings/sync", {
          accountId: "user_1",
          local: {},
          lastKnownVersion: null,
          localEdited: false,
        });
        expect(sync.status).toBe(409);
        expect(sync.body).toEqual({ error: "Turn on settings sync first." });
        expect(fake.calls).toHaveLength(before);

        const unknown = yield* call("PUT", "/api/cloud/sync", { enabled: false, extra: 1 });
        expect(unknown.status).toBe(400);
      }),
    );

    await runCloudApp({ dataDir, fake }, () =>
      Effect.gen(function* () {
        const status = yield* call("GET", "/api/cloud/status");
        expect(status.body).toMatchObject({ sync: { enabled: false } });

        yield* call("POST", "/api/cloud/signout");
        const after = yield* call("GET", "/api/cloud/status");
        expect(after.body).toMatchObject({ sync: { enabled: false, version: null } });
      }),
    );
  });
});

describe("telemetry account hash", () => {
  it("stamps the hash when signed in, omits it when signed out, and leaks no identity", async () => {
    const fake = makeFakeCloud();

    await runCloudApp(
      { dataDir: dirs.make("scuttle-cloud-"), fake, enableTelemetry: true },
      (_events, publish) =>
        Effect.gen(function* () {
          const telemetry = yield* TelemetryService;
          yield* telemetry.flushNow();
          yield* call("POST", "/api/cloud/signin/password", signInBody);
          yield* publish({ kind: "turn.upserted", turn: completedTurn("turn_in") });
          yield* telemetry.flushNow();
          yield* call("POST", "/api/cloud/signout");
          yield* publish({ kind: "turn.upserted", turn: completedTurn("turn_out") });
          yield* telemetry.flushNow();

          const batches = fake
            .telemetryCalls()
            .map((entry) =>
              Schema.decodeUnknownSync(TelemetryBatch)(
                JSON.parse(entry.body ?? "null"),
                strictParseOptions,
              ),
            );
          const [signedIn, signedOut] = batches
            .flatMap((batch) => batch.events)
            .filter((event) => event.eventType === "turn_completed");
          expect(signedIn?.accountHash).toBe(ACCOUNT_HASH);
          expect(signedOut).toBeDefined();
          expect(signedOut && "accountHash" in signedOut).toBe(false);

          const raw = fake
            .telemetryCalls()
            .map((entry) => entry.body ?? "")
            .join("");
          for (const secret of ["grace", "user_2", "example.com"]) {
            expect(raw).not.toContain(secret);
          }
        }),
    );
  });
});
