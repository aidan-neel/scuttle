import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as ServerConfig from "../../src/config.ts";
import * as MachineHeartbeat from "../../src/cloud/MachineHeartbeat.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { type CloudHandler, json, makeFakeCloud } from "./cloudHarness.ts";
import { makeFakeUpdates, REPORT } from "./fakeUpdates.ts";

const dirs = useTempDirs();

const TOKEN = "machine-token-0123456789abcdef";

const writeCreds = (path: string, overrides: Record<string, string> = {}) =>
  NodeFS.writeFileSync(
    path,
    JSON.stringify({
      server: "https://cloud.test",
      environmentId: "env_abc",
      environmentName: "box-1",
      accountLogin: "ada",
      machineToken: TOKEN,
      pairedAt: "2026-12-06T11:00:00.000Z",
      ...overrides,
    }),
  );

const ok =
  (nextHeartbeatSeconds = 30): CloudHandler =>
  () =>
    json({ environmentId: "env_abc", status: "online", nextHeartbeatSeconds });

const settle = () => Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

const run = (
  credsFile: "missing" | "present" | { readonly overrides: Record<string, string> },
  handler: CloudHandler,
  body: (input: {
    readonly fake: ReturnType<typeof makeFakeCloud>;
    readonly credsPath: string;
    readonly current: () => Effect.Effect<unknown>;
    readonly applyCalls: ReadonlyArray<string | undefined>;
  }) => Effect.Effect<void>,
) => {
  const credsPath = NodePath.join(dirs.make("scuttle-heartbeat-"), "cloud.json");
  const fake = makeFakeCloud(handler);
  const updates = makeFakeUpdates();
  if (credsFile === "present") writeCreds(credsPath);
  else if (credsFile !== "missing") writeCreds(credsPath, credsFile.overrides);

  const config = ServerConfig.layer({ dbPath: ":memory:", port: 0, version: "9.9.9-test" });
  const program = Effect.gen(function* () {
    const context = yield* Layer.build(
      MachineHeartbeat.layer({ credsPath, fetch: fake.fetch }).pipe(
        Layer.provide(config),
        Layer.provide(updates.layer),
      ),
    );
    const service = Context.get(context, MachineHeartbeat.MachineHeartbeat);
    yield* settle();
    yield* body({ fake, credsPath, current: service.current, applyCalls: updates.applyCalls });
  });

  return Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(TestClock.layer())));
};

describe("MachineHeartbeat", () => {
  it("heartbeats at once with the bearer token, the server version, and the update report", async () => {
    await run("present", ok(), ({ fake }) =>
      Effect.sync(() => {
        expect(fake.calls).toHaveLength(1);
        const [call] = fake.calls;
        expect(call?.url).toBe("https://cloud.test/v1/environments/env_abc/heartbeat");
        expect(call?.method).toBe("POST");
        expect(call?.authorization).toBe(`Bearer ${TOKEN}`);
        expect(JSON.parse(call?.body ?? "null")).toEqual({
          scuttleVersion: "9.9.9-test",
          localServer: "up",
          updates: REPORT,
        });
      }),
    );
  });

  it("starts an update run once per new request id from the heartbeat response", async () => {
    const requesting =
      (id: string): CloudHandler =>
      () =>
        json({
          environmentId: "env_abc",
          status: "online",
          nextHeartbeatSeconds: 30,
          updateRequest: { id, requestedAt: "2026-12-10T00:00:00.000Z" },
        });

    await run("present", requesting("req-1"), ({ fake, applyCalls }) =>
      Effect.gen(function* () {
        expect(applyCalls).toEqual(["req-1"]);

        yield* TestClock.adjust("30 seconds");
        yield* settle();
        expect(fake.calls).toHaveLength(2);
        expect(applyCalls).toEqual(["req-1"]);

        fake.setHandler(requesting("req-2"));
        yield* TestClock.adjust("30 seconds");
        yield* settle();
        expect(applyCalls).toEqual(["req-1", "req-2"]);
      }),
    );
  });

  it("starts no update run when the heartbeat response carries no request", async () => {
    await run("present", ok(), ({ applyCalls }) =>
      Effect.sync(() => {
        expect(applyCalls).toEqual([]);
      }),
    );
  });

  it("reports the linked machine after a successful heartbeat", async () => {
    await run("present", ok(), ({ current }) =>
      Effect.gen(function* () {
        expect(yield* current()).toEqual({ id: "env_abc", name: "box-1" });
      }),
    );
  });

  it("sends the next heartbeat after the interval the cloud asks for, clamped to 5 seconds", async () => {
    await run("present", ok(1), ({ fake }) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("4 seconds");
        yield* settle();
        expect(fake.calls).toHaveLength(1);
        yield* TestClock.adjust("2 seconds");
        yield* settle();
        expect(fake.calls).toHaveLength(2);
      }),
    );
  });

  it("sends no request when no pairing file exists", async () => {
    await run("missing", ok(), ({ fake, current }) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("2 minutes");
        yield* settle();
        expect(fake.calls).toHaveLength(0);
        expect(yield* current()).toBeNull();
      }),
    );
  });

  it("picks up a pairing made while the server runs", async () => {
    await run("missing", ok(), ({ fake, credsPath, current }) =>
      Effect.gen(function* () {
        writeCreds(credsPath);
        yield* TestClock.adjust("30 seconds");
        yield* settle();
        expect(fake.calls).toHaveLength(1);
        expect(yield* current()).toEqual({ id: "env_abc", name: "box-1" });
      }),
    );
  });

  it("clears the binding on 401 and stops sending that token", async () => {
    await run(
      "present",
      () => json({ error: "revoked" }, 401),
      ({ fake, credsPath, current }) =>
        Effect.gen(function* () {
          expect(fake.calls).toHaveLength(1);
          expect(yield* current()).toBeNull();

          yield* TestClock.adjust("10 minutes");
          yield* settle();
          expect(fake.calls).toHaveLength(1);

          writeCreds(credsPath, { machineToken: "fresh-token-0123456789abcdef" });
          fake.setHandler(ok());
          yield* TestClock.adjust("30 seconds");
          yield* settle();
          expect(fake.calls).toHaveLength(2);
          expect(fake.calls[1]?.authorization).toBe("Bearer fresh-token-0123456789abcdef");
          expect(yield* current()).toEqual({ id: "env_abc", name: "box-1" });
        }),
    );
  });

  it("keeps the last binding and retries after a server error", async () => {
    await run("present", ok(), ({ fake, current }) =>
      Effect.gen(function* () {
        fake.setHandler(() => json({ error: "down" }, 503));
        yield* TestClock.adjust("30 seconds");
        yield* settle();
        expect(fake.calls).toHaveLength(2);
        expect(yield* current()).toEqual({ id: "env_abc", name: "box-1" });

        yield* TestClock.adjust("30 seconds");
        yield* settle();
        expect(fake.calls).toHaveLength(3);
      }),
    );
  });

  it("never sends the token to a plain-http server that is not loopback", async () => {
    await run({ overrides: { server: "http://cloud.test" } }, ok(), ({ fake, current }) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("2 minutes");
        yield* settle();
        expect(fake.calls).toHaveLength(0);
        expect(yield* current()).toBeNull();
      }),
    );
  });
});
