import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { useTempDirs } from "../support/tempDirs.ts";
import {
  call,
  json,
  makeFakeCloud,
  readCloudFile,
  runCloudApp,
  SESSION_TOKEN,
  standardHandler,
} from "./cloudHarness.ts";

const dirs = useTempDirs();

const signIn = () =>
  call("POST", "/api/cloud/signin/password", {
    mode: "sign-in",
    email: "grace@example.com",
    password: "hunter2hunter2",
  });

const callsTo = (fake: ReturnType<typeof makeFakeCloud>, path: string) =>
  fake.calls.filter((entry) => entry.url.endsWith(path));

const storedUser = (dataDir: string) => JSON.parse(readCloudFile(dataDir)).session.user;

describe("account profile update", () => {
  it("forwards only the given keys with the bearer and persists the new name", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir, fake }, () =>
      Effect.gen(function* () {
        yield* signIn();
        const reply = yield* call("PATCH", "/api/cloud/profile", { displayName: "Grace Hopper" });

        expect(reply.status).toBe(200);
        expect(reply.body).toMatchObject({
          account: { kind: "signed-in", user: { name: "Grace Hopper" } },
        });

        const [update] = callsTo(fake, "/v1/auth/profile");
        expect(update?.method).toBe("PATCH");
        expect(update?.authorization).toBe(`Bearer ${SESSION_TOKEN}`);
        expect(JSON.parse(update?.body ?? "null")).toEqual({ displayName: "Grace Hopper" });
      }),
    );

    expect(storedUser(dataDir)).toMatchObject({ name: "Grace Hopper" });
  });

  it("persists a new email sent with the current password", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    const fake = makeFakeCloud();
    const change = { email: "hopper@example.com", currentPassword: "hunter2hunter2" };

    await runCloudApp({ dataDir, fake }, () =>
      Effect.gen(function* () {
        yield* signIn();
        const reply = yield* call("PATCH", "/api/cloud/profile", change);

        expect(reply.body).toMatchObject({
          account: { kind: "signed-in", user: { email: "hopper@example.com" } },
        });
        expect(JSON.parse(callsTo(fake, "/v1/auth/profile")[0]?.body ?? "null")).toEqual(change);
      }),
    );

    expect(storedUser(dataDir)).toMatchObject({ email: "hopper@example.com" });
    expect(readCloudFile(dataDir)).not.toContain(change.currentPassword);
  });
});

describe("profile update rules", () => {
  it("forwards a null display name so Connect clears it", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn();
        const reply = yield* call("PATCH", "/api/cloud/profile", { displayName: null });

        expect(reply.status).toBe(200);
        expect(JSON.parse(callsTo(fake, "/v1/auth/profile")[0]?.body ?? "null")).toEqual({
          displayName: null,
        });
      }),
    );
  });

  it("rejects an update that changes neither the name nor the email", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn();
        const reply = yield* call("PATCH", "/api/cloud/profile", { currentPassword: "hunter2" });

        expect(reply.status).toBe(400);
        expect(callsTo(fake, "/v1/auth/profile")).toEqual([]);
      }),
    );
  });
});

describe("password change", () => {
  it("forwards the body and records that the account has a password", async () => {
    const dataDir = dirs.make("scuttle-cloud-");
    const fake = makeFakeCloud();
    const change = { newPassword: "correct horse battery" };

    await runCloudApp({ dataDir, fake }, () =>
      Effect.gen(function* () {
        yield* signIn();
        const reply = yield* call("POST", "/api/cloud/password/change", change);

        expect(reply.status).toBe(200);
        expect(reply.body).toMatchObject({
          account: { kind: "signed-in", user: { hasPassword: true } },
        });

        const [sent] = callsTo(fake, "/v1/auth/password/change");
        expect(sent?.authorization).toBe(`Bearer ${SESSION_TOKEN}`);
        expect(JSON.parse(sent?.body ?? "null")).toEqual(change);
      }),
    );

    expect(storedUser(dataDir)).toMatchObject({ hasPassword: true });
    expect(readCloudFile(dataDir)).not.toContain(change.newPassword);
  });
});

const accountWrites = [
  {
    method: "PATCH",
    route: "/api/cloud/profile",
    upstream: "/v1/auth/profile",
    body: { displayName: "Grace Hopper" },
  },
  {
    method: "POST",
    route: "/api/cloud/password/change",
    upstream: "/v1/auth/password/change",
    body: { currentPassword: "hunter2hunter2", newPassword: "correct horse battery" },
  },
];

describe.each(accountWrites)("$method $route", ({ method, route, upstream, body }) => {
  it("answers 401 without contacting Scuttle Connect when signed out", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        const reply = yield* call(method, route, body);

        expect(reply.status).toBe(401);
        expect(fake.calls).toEqual([]);
      }),
    );
  });

  it("rejects a body with an unknown key", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn();
        const reply = yield* call(method, route, { ...body, role: "admin" });

        expect(reply.status).toBe(400);
        expect(callsTo(fake, upstream)).toEqual([]);
      }),
    );
  });

  it.each([400, 403])("passes an upstream %i through and stays signed in", async (status) => {
    const fake = makeFakeCloud((entry) =>
      entry.url.endsWith(upstream)
        ? json({ error: "Current password is incorrect." }, status)
        : standardHandler(entry),
    );

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn();
        const reply = yield* call(method, route, body);

        expect(reply.status).toBe(status);
        expect(reply.body).toEqual({ error: "Current password is incorrect." });

        const after = yield* call("GET", "/api/cloud/status");
        expect(after.body).toMatchObject({
          account: { kind: "signed-in", user: { name: "Grace" } },
        });
      }),
    );
  });
  it("keeps the session when Connect rejects the current password with 401", async () => {
    const fake = makeFakeCloud((entry) =>
      entry.url.endsWith(upstream)
        ? json({ error: "The current password is incorrect." }, 401)
        : standardHandler(entry),
    );

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn();
        const reply = yield* call(method, route, body);

        expect(reply.status).toBe(403);
        expect(reply.body).toEqual({ error: "The current password is incorrect." });
        expect(callsTo(fake, "/v1/auth/me").length).toBeGreaterThan(0);

        const after = yield* call("GET", "/api/cloud/status");
        expect(after.body).toMatchObject({ account: { kind: "signed-in" } });
      }),
    );
  });

  it("signs out when Connect no longer accepts the session", async () => {
    const fake = makeFakeCloud((entry) =>
      entry.url.endsWith(upstream) || entry.url.endsWith("/v1/auth/me")
        ? json({ error: "Sign in required." }, 401)
        : standardHandler(entry),
    );

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn();
        const reply = yield* call(method, route, body);

        expect(reply.status).toBe(401);

        const after = yield* call("GET", "/api/cloud/status");
        expect(after.body).toMatchObject({ account: { kind: "signed-out" } });
      }),
    );
  });
});
