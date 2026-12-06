import { describe, expect, it } from "bun:test";
import { strictParseOptions, TelemetryBatch } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { TelemetryService } from "../../src/cloud/TelemetryService.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import {
  call,
  completedTurn,
  makeFakeCloud,
  readCloudFile,
  runCloudApp,
  SESSION_TOKEN,
  signIn,
} from "./cloudHarness.ts";

const dirs = useTempDirs();

const flush = Effect.flatMap(TelemetryService, (telemetry) => telemetry.flushNow());
const queued = Effect.flatMap(TelemetryService, (telemetry) => telemetry.queuedCount());

describe("telemetry", () => {
  it("sends a strict, anonymous batch with no auth header and no message text", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    const fake = makeFakeCloud();
    const marker = "UNIQUE-PROMPT-MARKER-7f3a";

    await runCloudApp({ dataDir, fake, enableTelemetry: true }, (_events, publish) =>
      Effect.gen(function* () {
        yield* signIn;
        yield* publish({
          kind: "turn.upserted",
          turn: completedTurn("turn_1", { userMessage: marker }),
        });
        yield* publish({
          kind: "turn.upserted",
          turn: completedTurn("turn_1", { userMessage: marker }),
        });
        yield* publish({
          kind: "turn.upserted",
          turn: completedTurn("turn_2", { model: "weird model name!" }),
        });
        yield* publish({
          kind: "turn.upserted",
          turn: completedTurn("turn_3", { status: "running" }),
        });
        yield* flush;

        const [sent, ...rest] = fake.telemetryCalls();
        expect(rest).toHaveLength(0);
        expect(sent?.url).toBe("https://cloud.test/v1/telemetry/events");
        expect(sent?.authorization).toBeNull();
        expect(sent?.body).not.toContain(marker);
        expect(sent?.body).not.toContain("my-work-claude");
        expect(sent?.body).not.toContain(SESSION_TOKEN);

        const payload: unknown = JSON.parse(sent?.body ?? "null");
        const batch = Schema.decodeUnknownSync(TelemetryBatch)(payload, strictParseOptions);
        expect(batch.events.map((event) => event.eventType)).toEqual([
          "app_started",
          "turn_completed",
          "turn_completed",
        ]);
        expect(batch.events[1]).toMatchObject({
          eventType: "turn_completed",
          provider: "claude",
          model: "claude-sonnet-4-5",
          inputTokens: 1000,
          outputTokens: 200,
          cacheReadTokens: 50,
          cacheWriteTokens: 7,
          durationMs: 5500,
          costUsd: 0.25,
          isDesktop: false,
        });
        expect(batch.events[2]).toMatchObject({ model: "other" });
        expect(new Set(batch.events.map((event) => event.installId)).size).toBe(1);
        expect(readCloudFile(dataDir)).toContain(batch.events[0]!.installId);
      }),
    );
  });

  it("drops the queue immediately when the toggle turns off, and sends nothing after", async () => {
    const fake = makeFakeCloud();

    await runCloudApp(
      { dataDir: dirs.make("scuttle-cloud-"), fake, enableTelemetry: true },
      (_e, publish) =>
        Effect.gen(function* () {
          yield* publish({ kind: "turn.upserted", turn: completedTurn("turn_1") });
          expect(yield* queued).toBeGreaterThan(0);

          const off = yield* call("PUT", "/api/cloud/telemetry", { enabled: false });
          expect(off.body).toMatchObject({ telemetry: { enabled: false, blockedBy: null } });
          expect(yield* queued).toBe(0);

          yield* publish({ kind: "turn.upserted", turn: completedTurn("turn_2") });
          yield* flush;
          expect(yield* queued).toBe(0);
          expect(fake.telemetryCalls()).toHaveLength(0);
        }),
    );
  });

  for (const blockedBy of ["DO_NOT_TRACK", "SCUTTLE_TELEMETRY"] as const) {
    it(`sends nothing when ${blockedBy} blocks telemetry`, async () => {
      const fake = makeFakeCloud();

      await runCloudApp(
        {
          dataDir: dirs.make("scuttle-cloud-"),
          fake,
          enableTelemetry: true,
          telemetryBlockedBy: blockedBy,
        },
        (_e, publish) =>
          Effect.gen(function* () {
            yield* publish({ kind: "turn.upserted", turn: completedTurn("turn_1") });
            yield* flush;
            expect(yield* queued).toBe(0);
            expect(fake.telemetryCalls()).toHaveLength(0);

            const status = yield* call("GET", "/api/cloud/status");
            expect(status.body).toMatchObject({ telemetry: { enabled: false, blockedBy } });
          }),
      );
    });
  }

  it("sends nothing when delivery is not enabled for the app", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, (_e, publish) =>
      Effect.gen(function* () {
        yield* publish({ kind: "turn.upserted", turn: completedTurn("turn_1") });
        yield* flush;
        expect(fake.calls).toHaveLength(0);
      }),
    );
  });

  it("drops a failed batch without retrying or throwing", async () => {
    const fake = makeFakeCloud(() => {
      throw new TypeError("fetch failed");
    });

    await runCloudApp(
      { dataDir: dirs.make("scuttle-cloud-"), fake, enableTelemetry: true },
      (_e, publish) =>
        Effect.gen(function* () {
          yield* publish({ kind: "turn.upserted", turn: completedTurn("turn_1") });
          yield* flush;
          expect(yield* queued).toBe(0);
          yield* flush;
          expect(fake.telemetryCalls()).toHaveLength(1);
        }),
    );
  });
});
