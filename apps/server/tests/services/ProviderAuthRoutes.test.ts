import { afterEach, describe, expect, it } from "bun:test";
import { handleProviderAuthRoute } from "../../src/providerAuthRoutes.ts";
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
): Promise<{ readonly status: number; readonly json: unknown }> => {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url.href, {
    method,
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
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
    expect((await call(h, "GET", "/api/provider-auth/claude/login")).status).toBe(404);
    expect((await call(h, "DELETE", "/api/provider-auth/claude/login")).status).toBe(404);
  });

  it("starts, reads and cancels a login", async () => {
    const h = await setup();

    const started = await call(h, "POST", "/api/provider-auth/claude/login");
    const read = await call(h, "GET", "/api/provider-auth/claude/login");
    const cancelled = await call(h, "DELETE", "/api/provider-auth/claude/login");

    expect(started.status).toBe(200);
    expect((read.json as { id: string }).id).toBe((started.json as { id: string }).id);
    expect((cancelled.json as { state: { kind: string } }).state.kind).toBe("cancelled");
  });

  it("answers 409 for a code when the login is not awaiting the user", async () => {
    const h = await setup({ FAKE_MODE: "ok" });
    await call(h, "POST", "/api/provider-auth/claude/login");
    await h.waitForState("claude", "connected");

    const { status } = await call(h, "POST", "/api/provider-auth/claude/login/code", {
      code: "abc",
    });

    expect(status).toBe(409);
  });

  it("answers 400 for a bad body and for a rejected key without echoing it", async () => {
    const h = await setup();
    const key = "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV9876";

    const badBody = await call(h, "PUT", "/api/provider-auth/claude/api-key", { apiKey: "x" });
    const rejected = await call(h, "PUT", "/api/provider-auth/claude/api-key", { apiKey: key });

    expect(badBody.status).toBe(400);
    expect(rejected.status).toBe(400);
    expect(JSON.stringify(rejected.json)).not.toContain(key);
    expect((rejected.json as { error: string }).error).toContain("Anthropic rejected this key");
  });

  it("serves api-key removal and sign-out as auth info", async () => {
    const h = await setup();

    const removed = await call(h, "DELETE", "/api/provider-auth/claude/api-key");
    const signedOut = await call(h, "POST", "/api/provider-auth/claude/sign-out");

    expect(removed.status).toBe(200);
    expect(signedOut.status).toBe(200);
    expect((signedOut.json as { providerId: string }).providerId).toBe("claude");
  });

  it("falls through for paths it does not own", async () => {
    const h = await setup();
    const url = new URL("http://localhost/api/providers");

    const response = await h.auth((s) => handleProviderAuthRoute(new Request(url.href), url, s));

    expect(response).toBeNull();
  });
});
