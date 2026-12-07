import { afterEach, describe, expect, it } from "bun:test";
import { handleProviderAuthRoute } from "../../src/providerAuthRoutes.ts";
import { ProviderId } from "@scuttle/shared/ids";
import { type AuthHarness, makeAuthHarness } from "../support/providerAuthHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();
let harness: AuthHarness | undefined;

afterEach(async () => {
  await harness?.dispose();
  harness = undefined;
});

const setup = async (env: Record<string, string> = {}) => {
  const rejecting = (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch;
  const h = makeAuthHarness(temp.make("scuttle-auth-routes-"), { fetch: rejecting });
  harness = h;
  await h.useFake("claude", env);
  return h;
};

const call = async (
  h: AuthHarness,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ readonly status: number; readonly json: unknown }> => {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url.href, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await h.auth((s) => handleProviderAuthRoute(req, url, s));
  if (response === null) throw new Error(`No route matched ${method} ${path}`);
  return { status: response.status, json: await response.json() };
};

describe("provider auth routes", () => {
  it("lists auth info for every provider", async () => {
    const h = await setup();

    const { status, json } = await call(h, "GET", "/api/provider-auth");

    expect(status).toBe(200);
    expect((json as ReadonlyArray<{ providerId: string }>).map((i) => i.providerId)).toContain(
      "claude",
    );
  });

  it("answers 404 for an unknown provider and an unstarted login", async () => {
    const h = await setup();

    expect((await call(h, "GET", "/api/provider-auth/nope")).status).toBe(404);
    expect((await call(h, "GET", "/api/provider-auth/claude/login/s1")).status).toBe(404);
    expect((await call(h, "DELETE", "/api/provider-auth/claude/login/s1")).status).toBe(404);
    expect((await call(h, "GET", "/api/provider-auth/nope/login/s1")).status).toBe(404);
  });

  it("starts, reads and cancels a login", async () => {
    const h = await setup();

    const started = await call(h, "POST", "/api/provider-auth/claude/login");
    const sessionPath = `/api/provider-auth/claude/login/${(started.json as { id: string }).id}`;
    const read = await call(h, "GET", sessionPath);
    const wrong = await call(h, "DELETE", "/api/provider-auth/claude/login/not-this-one");
    const cancelled = await call(h, "DELETE", sessionPath);

    expect(started.status).toBe(200);
    expect((read.json as { id: string }).id).toBe((started.json as { id: string }).id);
    expect(wrong.status).toBe(409);
    expect((wrong.json as { error: string }).error).toBe(
      "This sign-in was replaced by a newer one.",
    );
    expect((cancelled.json as { state: { kind: string } }).state.kind).toBe("cancelled");
  });

  it("no longer serves the session-less login routes", async () => {
    const h = await setup();
    const url = new URL("http://localhost/api/provider-auth/claude/login");

    const response = await h.auth((s) =>
      handleProviderAuthRoute(new Request(url.href, { method: "DELETE" }), url, s),
    );

    expect(response).toBeNull();
  });

  it("answers 409 for a code when the login is not awaiting the user", async () => {
    const h = await setup({ FAKE_MODE: "ok" });
    await call(h, "POST", "/api/provider-auth/claude/login");
    await h.waitForState("claude", "connected");

    const started = await h.session(ProviderId.make("claude"));
    const { status } = await call(h, "POST", `/api/provider-auth/claude/login/${started.id}/code`, {
      code: "abc",
    });

    expect(status).toBe(409);
  });

  it("answers 400 for a bad body and 200 rejected for a refused key without echoing it", async () => {
    const h = await setup();
    const key = "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV9876";

    const badBody = await call(h, "PUT", "/api/provider-auth/claude/api-key", { apiKey: "x" });
    const rejected = await call(h, "PUT", "/api/provider-auth/claude/api-key", { apiKey: key });

    expect(badBody.status).toBe(400);
    expect(rejected.status).toBe(200);
    expect(JSON.stringify(rejected.json)).not.toContain(key);
    expect(rejected.json).toEqual({
      kind: "rejected",
      message: "Anthropic rejected this key. Check it and try again.",
    });
  });

  it("serves api-key removal and sign-out as auth info", async () => {
    const h = await setup();

    const removed = await call(h, "DELETE", "/api/provider-auth/claude/api-key");
    const signedOut = await call(h, "POST", "/api/provider-auth/claude/sign-out");

    expect(removed.status).toBe(200);
    expect(signedOut.status).toBe(200);
    expect((signedOut.json as { providerId: string }).providerId).toBe("claude");
  });

  it("answers 400 for a malformed path escape instead of failing", async () => {
    const h = await setup();

    expect((await call(h, "GET", "/api/provider-auth/%E0")).status).toBe(400);
    expect((await call(h, "DELETE", "/api/provider-auth/claude/login/%E0")).status).toBe(400);
  });

  it("refuses mutating calls from a foreign origin and still allows local and origin-less ones", async () => {
    const h = await setup();
    const evil = { origin: "https://evil.example" };

    const signOut = await call(h, "POST", "/api/provider-auth/claude/sign-out", undefined, evil);
    const start = await call(h, "POST", "/api/provider-auth/claude/login", undefined, evil);
    const keyPut = await call(h, "PUT", "/api/provider-auth/claude/api-key", { apiKey: "x" }, evil);
    const local = await call(h, "POST", "/api/provider-auth/claude/sign-out", undefined, {
      origin: "http://localhost:5173",
    });
    const sameHost = await call(h, "POST", "/api/provider-auth/claude/sign-out", undefined, {
      origin: "http://localhost",
    });
    const read = await call(h, "GET", "/api/provider-auth/claude", undefined, evil);

    expect([signOut.status, start.status, keyPut.status]).toEqual([403, 403, 403]);
    expect(local.status).toBe(200);
    expect(sameHost.status).toBe(200);
    expect(read.status).toBe(200);
  });

  it("falls through for paths it does not own", async () => {
    const h = await setup();
    const url = new URL("http://localhost/api/providers");

    const response = await h.auth((s) => handleProviderAuthRoute(new Request(url.href), url, s));

    expect(response).toBeNull();
  });
});
