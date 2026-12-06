import { afterEach, describe, expect, test } from "bun:test";
import { AuthMeResponse, DevicePollResponse, DeviceStartResponse } from "@scuttle/contracts";
import {
  type CloudHarness,
  PUBLIC_URL,
  bootCloud,
  cookieValue,
  ErrorBody,
} from "./support/cloudHarness.ts";

let cloud: CloudHarness;

afterEach(async () => {
  await cloud.stop();
});

describe("GitHub sign-in", () => {
  test("signs a desktop app in through the device flow and returns its user from /me", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");

    const me = await cloud.json(AuthMeResponse, "/v1/auth/me", {
      token: sessionToken,
    });

    expect(sessionToken).toStartWith("scs_");
    expect(me.status).toBe(200);
    expect(me.body.user.login).toBe("alice");
    expect(me.body.user.id).toStartWith("usr_");
  });

  test("sets an HttpOnly, SameSite=Lax session cookie and redirects to the return path", async () => {
    cloud = await bootCloud();
    const started = await cloud.call("/v1/auth/github/start?return=%2Fpair%3Fcode%3DABCD-EFGH");
    const state = new URL(started.headers.get("location") ?? "").searchParams.get("state");
    const stateCookie = cookieValue(started, "scuttle_oauth_state");

    const callback = await cloud.call(`/v1/auth/github/callback?code=alice&state=${state}`, {
      cookie: `scuttle_oauth_state=${stateCookie}`,
    });
    const sessionCookie = callback.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith("scuttle_session="));

    expect(started.status).toBe(302);
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe(`${PUBLIC_URL}/pair?code=ABCD-EFGH`);
    expect(sessionCookie).toContain("HttpOnly");
    expect(sessionCookie).toContain("SameSite=Lax");
    expect(sessionCookie).not.toContain("Secure");
  });

  test("rejects a callback whose state does not match the state cookie", async () => {
    cloud = await bootCloud();
    const started = await cloud.call("/v1/auth/github/start?return=/device");
    const stateCookie = cookieValue(started, "scuttle_oauth_state");

    const forged = await cloud.call("/v1/auth/github/callback?code=mallory&state=forged-state", {
      cookie: `scuttle_oauth_state=${stateCookie}`,
    });
    const noCookie = await cloud.call("/v1/auth/github/callback?code=mallory&state=forged-state");

    expect(forged.status).toBe(400);
    expect(cookieValue(forged, "scuttle_session")).toBeNull();
    expect(noCookie.status).toBe(400);
  });

  test.each(["//evil.test/x", "https://evil.test/", "/\\evil.test", "pair"])(
    "refuses to start sign-in with the off-site return path %p",
    async (returnPath) => {
      cloud = await bootCloud();

      const started = await cloud.call(
        `/v1/auth/github/start?return=${encodeURIComponent(returnPath)}`,
      );

      expect(started.status).toBe(400);
    },
  );

  test("answers 503 when the server has no GitHub OAuth app configured", async () => {
    cloud = await bootCloud(
      { GITHUB_CLIENT_ID: undefined, GITHUB_CLIENT_SECRET: undefined },
      { liveGithub: true },
    );

    const started = await cloud.json(ErrorBody, "/v1/auth/github/start?return=/pair");

    expect(started.status).toBe(503);
    expect(started.body.error).toBe("GitHub sign-in is not configured on this server.");
  });
});

describe("browser session CSRF guard", () => {
  test("refuses a cookie-authenticated approve without a same-origin Origin header", async () => {
    cloud = await bootCloud();
    const { cookie } = await cloud.signIn("alice");
    const device = await cloud.json(DeviceStartResponse, "/v1/auth/device/start", {
      method: "POST",
    });

    const noOrigin = await cloud.call("/v1/auth/device/approve", {
      body: { userCode: device.body.userCode },
      cookie,
    });
    const otherOrigin = await cloud.call("/v1/auth/device/approve", {
      body: { userCode: device.body.userCode },
      cookie,
      origin: "https://evil.test",
    });
    const sameOrigin = await cloud.call("/v1/auth/device/approve", {
      body: { userCode: device.body.userCode },
      cookie,
      origin: PUBLIC_URL,
    });

    expect(noOrigin.status).toBe(403);
    expect(otherOrigin.status).toBe(403);
    expect(sameOrigin.status).toBe(204);
  });
});

describe("device sign-in codes", () => {
  test("hand out the session token once; a second poll reads as expired", async () => {
    cloud = await bootCloud();
    const { cookie } = await cloud.signIn("alice");
    const device = await cloud.json(DeviceStartResponse, "/v1/auth/device/start", {
      method: "POST",
    });
    await cloud.call("/v1/auth/device/approve", {
      body: { userCode: device.body.userCode.toLowerCase().replace("-", " ") },
      cookie,
      origin: PUBLIC_URL,
    });

    const first = await cloud.json(DevicePollResponse, "/v1/auth/device/poll", {
      body: { deviceCode: device.body.deviceCode },
    });
    const second = await cloud.json(DevicePollResponse, "/v1/auth/device/poll", {
      body: { deviceCode: device.body.deviceCode },
    });

    expect(first.body).toMatchObject({ status: "approved", user: { login: "alice" } });
    expect(first.body.status === "approved" ? first.body.sessionToken : "").toStartWith("scs_");
    expect(second.body).toEqual({ status: "expired" });
  });

  test("redeem a code approved in its last second within 5 minutes of approval, and not after", async () => {
    cloud = await bootCloud();
    const { cookie } = await cloud.signIn("alice");
    const start = () =>
      cloud.json(DeviceStartResponse, "/v1/auth/device/start", { method: "POST" });
    const late = await start();
    const abandoned = await start();
    const pollFor = (deviceCode: string) =>
      cloud.json(DevicePollResponse, "/v1/auth/device/poll", { body: { deviceCode } });

    cloud.clock.advance(10 * 60_000 - 1);
    for (const started of [late, abandoned]) {
      await cloud.call("/v1/auth/device/approve", {
        body: { userCode: started.body.userCode },
        cookie,
        origin: PUBLIC_URL,
      });
    }
    cloud.clock.advance(5 * 60_000 - 1);
    const redeemed = await pollFor(late.body.deviceCode);
    cloud.clock.advance(1);
    const tooLate = await pollFor(abandoned.body.deviceCode);

    expect(redeemed.body).toMatchObject({ status: "approved", user: { login: "alice" } });
    expect(tooLate.body).toEqual({ status: "expired" });
  });

  test("answer 404 for a device code the server never issued", async () => {
    cloud = await bootCloud();

    const polled = await cloud.json(ErrorBody, "/v1/auth/device/poll", {
      body: { deviceCode: "scd_unknown-device-code" },
    });

    expect(polled.status).toBe(404);
  });
});

describe("sessions", () => {
  test("logout revokes the bearer session", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");

    const loggedOut = await cloud.call("/v1/auth/logout", { method: "POST", token: sessionToken });
    const me = await cloud.call("/v1/auth/me", { token: sessionToken });

    expect(loggedOut.status).toBe(204);
    expect(me.status).toBe(401);
  });

  test("slide with use and expire after 90 idle days", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");
    const me = () => cloud.call("/v1/auth/me", { token: sessionToken });
    const day = 24 * 60 * 60_000;

    cloud.clock.advance(89 * day);
    const afterFirstGap = await me();
    cloud.clock.advance(89 * day);
    const afterSecondGap = await me();
    cloud.clock.advance(90 * day);
    const afterIdle = await me();
    cloud.clock.advance(-90 * day);
    const rewound = await me();

    expect(afterFirstGap.status).toBe(200);
    expect(afterSecondGap.status).toBe(200);
    expect(afterIdle.status).toBe(401);
    expect(rewound.status).toBe(401);
  });

  test("idle for 90 days are deleted when anyone signs in, without being used first", async () => {
    cloud = await bootCloud();
    const alice = await cloud.signIn("alice");
    const day = 24 * 60 * 60_000;

    cloud.clock.advance(90 * day);
    await cloud.signIn("bob");
    cloud.clock.advance(-90 * day);
    const me = await cloud.call("/v1/auth/me", { token: alice.sessionToken });

    expect(me.status).toBe(401);
  });

  test("a machine token is not a user session", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");
    const { machineToken } = await cloud.pairMachine(sessionToken);

    const me = await cloud.call("/v1/auth/me", { token: machineToken });
    const settings = await cloud.call("/v1/settings", { token: machineToken });

    expect(me.status).toBe(401);
    expect(settings.status).toBe(401);
  });
});
