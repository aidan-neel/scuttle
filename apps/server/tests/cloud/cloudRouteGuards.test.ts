import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { useTempDirs } from "../support/tempDirs.ts";
import { json, makeFakeCloud, rawCall, runCloudApp, signIn } from "./cloudHarness.ts";

const dirs = useTempDirs();

const JSON_HEADERS = { "Content-Type": "application/json" };
const SYNC_BODY = JSON.stringify({
  local: { theme: "dark" },
  lastKnownVersion: null,
  localEdited: false,
  accountId: "user_1",
});
const SETTINGS = { version: 1, settings: {}, updatedAt: "2026-12-06T00:00:00Z" };

describe("cloud route origin guard", () => {
  for (const [path, body] of [
    ["/api/cloud/pair/approve", JSON.stringify({ code: "K7QD-3MXH" })],
    ["/api/cloud/settings/sync", SYNC_BODY],
  ] as const) {
    it(`rejects a POST to ${path} from another site before calling the cloud`, async () => {
      const fake = makeFakeCloud();

      await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
        Effect.gen(function* () {
          yield* signIn;
          const before = fake.calls.length;

          const response = yield* rawCall("POST", path, {
            headers: { ...JSON_HEADERS, Origin: "https://evil.example" },
            body,
          });
          expect(response.status).toBe(403);
          expect(response.body).toEqual({
            error: "Scuttle Connect settings only accept requests from Scuttle itself.",
          });
          expect(fake.calls).toHaveLength(before);
        }),
      );
    });
  }

  it("rejects a read of the account status from another site or local port", async () => {
    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake: makeFakeCloud() }, () =>
      Effect.gen(function* () {
        for (const Origin of ["https://evil.example", "http://localhost:5173"]) {
          const status = yield* rawCall("GET", "/api/cloud/status", { headers: { Origin } });
          expect(status.status).toBe(403);
        }
      }),
    );
  });

  it("accepts the request's own origin and no origin", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn;
        fake.setHandler(() => json(SETTINGS));

        for (const origin of ["http://127.0.0.1", null]) {
          const headers = origin === null ? JSON_HEADERS : { ...JSON_HEADERS, Origin: origin };
          const response = yield* rawCall("POST", "/api/cloud/settings/sync", {
            headers,
            body: SYNC_BODY,
          });
          expect(response.status).toBe(200);
        }
      }),
    );
  });
});

describe("cloud route content type", () => {
  it("rejects a text/plain body with 415 before calling the cloud", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn;
        const before = fake.calls.length;

        for (const path of ["/api/cloud/settings/sync", "/api/cloud/pair/approve"]) {
          const response = yield* rawCall("POST", path, {
            headers: { "Content-Type": "text/plain" },
            body: SYNC_BODY,
          });
          expect(response.status).toBe(415);
        }

        const telemetry = yield* rawCall("PUT", "/api/cloud/telemetry", {
          body: JSON.stringify({ enabled: false }),
        });
        expect(telemetry.status).toBe(415);
        expect(fake.calls).toHaveLength(before);
      }),
    );
  });

  it("accepts application/json with a charset", async () => {
    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake: makeFakeCloud() }, () =>
      Effect.gen(function* () {
        const response = yield* rawCall("PUT", "/api/cloud/telemetry", {
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({ enabled: false }),
        });
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({ telemetry: { enabled: false } });
      }),
    );
  });
});
