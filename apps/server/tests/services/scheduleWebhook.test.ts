import { describe, expect, it } from "bun:test";
import type { ScheduledTaskWebhookCredentials } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { handleScheduleApiRequest } from "../../src/scheduleRoutes.ts";
import { buildWebhookPrompt, makeWebhookRateLimiter } from "../../src/services/schedule/webhook.ts";
import {
  signWebhookBody,
  verifyWebhookRequest,
} from "../../src/services/schedule/webhookVerification.ts";
import { makeScheduleHarness } from "../support/scheduleHarness.ts";

const encode = (text: string) => new TextEncoder().encode(text);

const callRoute = (
  method: string,
  path: string,
  init: { readonly body?: string; readonly headers?: Record<string, string> } = {},
) => {
  const req = new Request(`http://localhost${path}`, {
    method,
    ...(init.body === undefined ? {} : { body: init.body }),
    headers: { "content-type": "application/json", ...init.headers },
  });
  return handleScheduleApiRequest(req, new URL(req.url)).pipe(
    Effect.flatMap((res) =>
      Effect.promise(async () => ({ status: res?.status ?? 0, body: await res?.json() })),
    ),
  );
};

describe("verifyWebhookRequest", () => {
  const secret = "a".repeat(64);
  const body = encode('{"ref":"main"}');

  it("accepts a matching bearer token and rejects a different one", () => {
    const base = { secret, signature: null, body };
    expect(verifyWebhookRequest({ ...base, authorization: `Bearer ${secret}` })).toBe(true);
    expect(verifyWebhookRequest({ ...base, authorization: "Bearer nope" })).toBe(false);
  });

  it("accepts an HMAC-SHA256 signature over the exact body and rejects a tampered body", () => {
    const signature = signWebhookBody(secret, body);
    expect(verifyWebhookRequest({ secret, authorization: null, signature, body })).toBe(true);
    expect(
      verifyWebhookRequest({ secret, authorization: null, signature, body: encode("{}") }),
    ).toBe(false);
  });

  it("rejects requests with no credentials", () => {
    expect(verifyWebhookRequest({ secret, authorization: null, signature: null, body })).toBe(
      false,
    );
  });
});

describe("webhook helpers", () => {
  it("rate limits each hook within its window and recovers after it", () => {
    const allow = makeWebhookRateLimiter({ max: 2, windowMs: 1_000 });
    expect([allow("h", 0), allow("h", 10), allow("h", 20)]).toEqual([true, true, false]);
    expect(allow("other", 20)).toBe(true);
    expect(allow("h", 1_011)).toBe(true);
  });

  it("appends the payload to the prompt as fenced, untrusted data", () => {
    const prompt = buildWebhookPrompt("Deploy", {
      contentType: "application/json",
      bodyText: '{"ref":"main"}',
    });
    expect(prompt).toContain("Deploy");
    expect(prompt).toContain('```json\n{"ref":"main"}\n```');
    expect(prompt).toContain("untrusted data");
  });
});

describe("schedule webhook trigger", () => {
  it("creates a webhook-only task and starts a run for an authenticated delivery", async () => {
    const h = makeScheduleHarness();
    await Effect.runPromise(
      Effect.gen(function* () {
        h.seedProjectRow((yield* Sqlite.SqliteDatabase).db);
        const created = yield* callRoute("POST", "/api/schedules", {
          body: JSON.stringify({
            projectId: h.project.id,
            name: "On push",
            prompt: "Summarize the push",
            webhook: true,
          }),
        });
        expect(created.status).toBe(201);
        const task = created.body as { id: string; webhook?: { hookId: string; path: string } };
        expect(task.webhook?.path).toBe(`/api/hooks/${task.webhook?.hookId}`);
        expect(JSON.stringify(created.body)).not.toContain("secret");

        const creds = (yield* callRoute("GET", `/api/schedules/${task.id}/webhook`))
          .body as ScheduledTaskWebhookCredentials;
        const payload = '{"ref":"refs/heads/main"}';

        const denied = yield* callRoute("POST", creds.path, {
          body: payload,
          headers: { authorization: "Bearer wrong" },
        });
        expect(denied.status).toBe(401);
        expect(h.createdThreads).toHaveLength(0);

        const signed = yield* callRoute("POST", creds.path, {
          body: payload,
          headers: { [creds.signatureHeader]: signWebhookBody(creds.secret, encode(payload)) },
        });
        expect(signed.status).toBe(202);
        expect(h.createdThreads).toHaveLength(1);
        expect(h.createdThreads[0]?.prompt).toContain("Summarize the push");
        expect(h.createdThreads[0]?.prompt).toContain(payload);

        const bearer = yield* callRoute("POST", creds.path, {
          body: "",
          headers: { authorization: `Bearer ${creds.secret}` },
        });
        expect(bearer.status).toBe(202);

        const after = (yield* callRoute("GET", `/api/schedules/${task.id}`)).body as {
          webhook?: { lastDeliveryAt?: string };
        };
        expect(after.webhook?.lastDeliveryAt).toBeDefined();
      }).pipe(Effect.provide(h.appLayer)),
    );
  });

  it("rejects unknown hooks, disabled tasks, rotated secrets, and removed webhooks", async () => {
    const h = makeScheduleHarness();
    await Effect.runPromise(
      Effect.gen(function* () {
        h.seedProjectRow((yield* Sqlite.SqliteDatabase).db);
        const task = (yield* callRoute("POST", "/api/schedules", {
          body: JSON.stringify({
            projectId: h.project.id,
            name: "Nightly",
            prompt: "Run",
            cronExpression: "@daily",
            webhook: true,
          }),
        })).body as { id: string };
        const creds = (yield* callRoute("GET", `/api/schedules/${task.id}/webhook`))
          .body as ScheduledTaskWebhookCredentials;
        const auth = (secret: string) => ({ headers: { authorization: `Bearer ${secret}` } });

        expect((yield* callRoute("POST", `/api/hooks/${"0".repeat(32)}`, auth("x"))).status).toBe(
          404,
        );

        const rotated = (yield* callRoute("POST", `/api/schedules/${task.id}/webhook/rotate`))
          .body as ScheduledTaskWebhookCredentials;
        expect(rotated.hookId).toBe(creds.hookId);
        expect(rotated.secret).not.toBe(creds.secret);
        expect((yield* callRoute("POST", creds.path, auth(creds.secret))).status).toBe(401);

        yield* callRoute("PATCH", `/api/schedules/${task.id}`, {
          body: JSON.stringify({ enabled: false }),
        });
        expect((yield* callRoute("POST", creds.path, auth(rotated.secret))).status).toBe(409);

        const removed = (yield* callRoute("PATCH", `/api/schedules/${task.id}`, {
          body: JSON.stringify({ webhook: false, enabled: true }),
        })).body as { webhook?: unknown };
        expect(removed.webhook).toBeUndefined();
        expect((yield* callRoute("POST", creds.path, auth(rotated.secret))).status).toBe(404);
        expect((yield* callRoute("GET", `/api/schedules/${task.id}/webhook`)).status).toBe(400);
        expect(h.createdThreads).toHaveLength(0);
      }).pipe(Effect.provide(h.appLayer)),
    );
  });

  it("refuses a task with no cron, runAt, or webhook", async () => {
    const h = makeScheduleHarness();
    await Effect.runPromise(
      Effect.gen(function* () {
        h.seedProjectRow((yield* Sqlite.SqliteDatabase).db);
        const res = yield* callRoute("POST", "/api/schedules", {
          body: JSON.stringify({ projectId: h.project.id, name: "None", prompt: "Run" }),
        });
        expect(res.status).toBe(400);
        expect(JSON.stringify(res.body)).toContain("webhook: true");
      }).pipe(Effect.provide(h.appLayer)),
    );
  });
});
