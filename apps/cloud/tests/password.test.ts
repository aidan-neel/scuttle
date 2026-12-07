import { afterEach, describe, expect, test } from "bun:test";
import { AuthMeResponse, PasswordAuthResponse } from "@scuttle/contracts";
import { type CloudHarness, ErrorBody, bootCloud } from "./support/cloudHarness.ts";

let cloud: CloudHarness;

afterEach(async () => {
  await cloud.stop();
});

const signUp = (body: unknown, ip = "10.0.0.1") =>
  cloud.call("/v1/auth/password/signup", { body, headers: { "X-Forwarded-For": ip } });

const logIn = (body: unknown, ip = "10.0.0.1") =>
  cloud.call("/v1/auth/password/login", { body, headers: { "X-Forwarded-For": ip } });

const boot = () => bootCloud({ SCUTTLE_CLOUD_TRUST_PROXY: "1" });

describe("email and password accounts", () => {
  test("signs up, then /me shows an email user and a 64-hex account hash", async () => {
    cloud = await boot();

    const created = await cloud.json(PasswordAuthResponse, "/v1/auth/password/signup", {
      body: { email: "Ada@Example.com", password: "correct horse", name: "Ada" },
    });
    const me = await cloud.json(AuthMeResponse, "/v1/auth/me", {
      token: created.body.sessionToken,
    });

    expect(created.status).toBe(201);
    expect(me.body.user).toMatchObject({
      provider: "email",
      email: "ada@example.com",
      login: "ada",
      name: "Ada",
      avatarUrl: null,
    });
    expect(me.body.accountHash).toMatch(/^[0-9a-f]{64}$/);
  });

  test("reports GitHub users with provider github and no email", async () => {
    cloud = await boot();
    const { sessionToken } = await cloud.signIn("alice");

    const me = await cloud.json(AuthMeResponse, "/v1/auth/me", { token: sessionToken });

    expect(me.body.user).toMatchObject({ provider: "github", email: null, login: "alice" });
  });

  test("answers a duplicate sign-up with 409", async () => {
    cloud = await boot();
    await signUp({ email: "a@x.com", password: "password-one" });

    const again = await signUp({ email: "A@X.com", password: "password-two" });

    expect(again.status).toBe(409);
    expect((await again.json()) as unknown).toEqual({
      error: "An account with this email already exists. Sign in instead.",
    });
  });

  test("logs in with a normalized email and returns a working session", async () => {
    cloud = await boot();
    await signUp({ email: "a@x.com", password: "password-one" });

    const login = await cloud.json(PasswordAuthResponse, "/v1/auth/password/login", {
      body: { email: "A@X.COM", password: "password-one" },
    });
    const me = await cloud.json(AuthMeResponse, "/v1/auth/me", {
      token: login.body.sessionToken,
    });

    expect(login.status).toBe(200);
    expect(me.body.user.email).toBe("a@x.com");
  });

  test("gives the identical 401 body for a wrong password and an unknown email", async () => {
    cloud = await boot();
    await signUp({ email: "a@x.com", password: "password-one" });

    const wrong = await logIn({ email: "a@x.com", password: "nope-nope" });
    const unknown = await logIn({ email: "ghost@x.com", password: "nope-nope" });

    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrong.text()).toBe(await unknown.text());
    expect((await cloud.json(ErrorBody, "/v1/auth/me")).status).toBe(401);
  });

  test.each([
    { email: "not-an-email", password: "password-one" },
    { email: "a@x.com", password: "short" },
    { email: "a@x.com", password: "password-one", extra: true },
  ])("rejects an invalid sign-up %p with 400", async (body) => {
    cloud = await boot();

    expect((await signUp(body)).status).toBe(400);
  });

  test("rate limits sign-up per address with 429", async () => {
    cloud = await boot();

    const statuses: Array<number> = [];
    for (let i = 0; i < 6; i += 1) {
      statuses.push((await signUp({ email: `u${i}@x.com`, password: "password-one" })).status);
    }

    expect(statuses.slice(0, 5)).toEqual([201, 201, 201, 201, 201]);
    expect(statuses[5]).toBe(429);
  });

  test("locks one email after repeated failures even across addresses", async () => {
    cloud = await boot();
    await signUp({ email: "a@x.com", password: "password-one" });

    for (let i = 0; i < 10; i += 1) {
      await logIn({ email: "a@x.com", password: "wrong-wrong" }, `10.1.0.${i}`);
    }
    const locked = await logIn({ email: "a@x.com", password: "password-one" }, "10.1.9.9");

    expect(locked.status).toBe(429);
  });

  test("holds the per-email limit when guesses arrive in parallel from many addresses", async () => {
    cloud = await boot();
    await signUp({ email: "a@x.com", password: "password-one" });

    const guesses = Array.from({ length: 30 }, (_, i) =>
      logIn({ email: "a@x.com", password: "wrong-wrong" }, `10.2.${Math.floor(i / 5)}.${i}`),
    );
    const statuses = (await Promise.all(guesses)).map((response) => response.status);

    expect(statuses.filter((status) => status === 401)).toHaveLength(10);
    expect(statuses.filter((status) => status === 429)).toHaveLength(20);
  });

  test("rejects an address that grows past 254 characters when lowercased", async () => {
    cloud = await boot();
    const local = "\u0130".repeat(127);

    const response = await signUp({ email: `${local}@x.com`, password: "password-one" });

    expect(response.status).toBe(400);
  });

  test("lets an email user approve a pairing", async () => {
    cloud = await boot();
    const created = await cloud.json(PasswordAuthResponse, "/v1/auth/password/signup", {
      body: { email: "a@x.com", password: "password-one" },
    });

    const paired = await cloud.pairMachine(created.body.sessionToken);

    expect(paired.environmentId).toStartWith("env_");
  });
});
