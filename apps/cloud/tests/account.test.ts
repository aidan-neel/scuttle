import { afterEach, describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import { EnvironmentList, PairStartResponse, SettingsSnapshot } from "@scuttle/contracts";
import {
  type CloudHarness,
  MACHINE,
  PUBLIC_URL,
  bootCloud,
  Health,
} from "./support/cloudHarness.ts";
import { captureOutput } from "./support/captureOutput.ts";

let cloud: CloudHarness;

afterEach(async () => {
  await cloud.stop();
});

describe("account deletion", () => {
  test("removes the user's sessions, settings, and environments, and kills their machine tokens", async () => {
    cloud = await bootCloud();
    const alice = await cloud.signIn("alice");
    const bob = await cloud.signIn("bob");
    const aliceMachine = await cloud.pairMachine(alice.sessionToken);
    const bobMachine = await cloud.pairMachine(bob.sessionToken);
    await cloud.call("/v1/settings", {
      method: "PUT",
      body: { baseVersion: 0, settings: { theme: "dusk" } },
      token: alice.sessionToken,
    });

    const deleted = await cloud.call("/v1/account", {
      method: "DELETE",
      token: alice.sessionToken,
    });
    const me = await cloud.call("/v1/auth/me", { token: alice.sessionToken });
    const beat = await cloud.call(`/v1/environments/${aliceMachine.environmentId}/heartbeat`, {
      body: {},
      token: aliceMachine.machineToken,
    });
    const bobBeat = await cloud.call(`/v1/environments/${bobMachine.environmentId}/heartbeat`, {
      body: {},
      token: bobMachine.machineToken,
    });
    const metrics = await (await cloud.call("/metrics")).text();
    const again = await cloud.signIn("alice");
    const freshSettings = await cloud.json(SettingsSnapshot, "/v1/settings", {
      token: again.sessionToken,
    });
    const freshEnvironments = await cloud.json(EnvironmentList, "/v1/environments", {
      token: again.sessionToken,
    });

    expect(deleted.status).toBe(204);
    expect(me.status).toBe(401);
    expect(beat.status).toBe(401);
    expect(bobBeat.status).toBe(200);
    expect(metrics).toContain("scuttle_users_total 1");
    expect(metrics).toContain('scuttle_linked_environments_total{status="online"} 1');
    expect(metrics).toContain('scuttle_linked_environments_total{status="offline"} 0');
    expect(freshSettings.body).toEqual({ version: 0, settings: {}, updatedAt: null });
    expect(freshEnvironments.body).toEqual({ environments: [] });
  });
});

describe("pages and static files", () => {
  test("/healthz answers ok", async () => {
    cloud = await bootCloud();

    expect((await cloud.json(Health, "/healthz")).body).toEqual({ ok: true });
  });

  test("/install.sh defaults the cloud URL to this server", async () => {
    cloud = await bootCloud();

    const script = await cloud.call("/install.sh");
    const text = await script.text();

    expect(script.headers.get("content-type")).toStartWith("text/x-shellscript");
    expect(text).toContain(`\${SCUTTLE_CLOUD_URL:-${PUBLIC_URL}}`);
    expect(text).not.toContain("${SCUTTLE_CLOUD_URL:-https://api.usescuttle.com}");
  });

  test("/privacy renders the privacy policy as HTML", async () => {
    cloud = await bootCloud();

    const page = await cloud.call("/privacy");

    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await page.text()).toContain("<h1>Scuttle Privacy Policy</h1>");
  });

  test("/pair shows the Scuttle logo and an SVG favicon its CSP allows", async () => {
    cloud = await bootCloud();

    const response = await cloud.call("/pair");
    const csp = response.headers.get("content-security-policy") ?? "";
    const page = await response.text();

    expect(page).toContain('<a class="brand" href="https://usescuttle.com"><svg');
    expect(page).toContain('aria-label="Scuttle"');
    expect(page).toContain('<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,');
    expect(csp).toContain("img-src data:");
  });

  test("/pair asks a signed-out visitor to sign in and returns them to the same code", async () => {
    cloud = await bootCloud();

    const page = await (await cloud.call("/pair?code=abcd%20efgh")).text();

    expect(page).toContain("Sign in with GitHub");
    expect(page).toContain(
      `/v1/auth/github/start?return=${encodeURIComponent("/pair?code=ABCD-EFGH")}`,
    );
    expect(page).not.toContain("<script");
  });

  test("/device shows a signed-in user an Approve form under a nonce CSP", async () => {
    cloud = await bootCloud();
    const { cookie } = await cloud.signIn("alice");

    const response = await cloud.call("/device?code=ABCD-EFGH", { cookie });
    const csp = response.headers.get("content-security-policy") ?? "";
    const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1];
    const page = await response.text();

    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(nonce).toBeString();
    expect(page).toContain(`<script nonce="${nonce}">`);
    expect(page).toContain('data-endpoint="/v1/auth/device/approve"');
    expect(page).toContain("Signed in as <strong>alice</strong>");
  });

  test("/pair shows a signed-in user the escaped name, hostname, OS and arch of the pending machine", async () => {
    cloud = await bootCloud();
    const { cookie } = await cloud.signIn("alice");
    const started = await cloud.json(PairStartResponse, "/v1/environments/pair/start", {
      body: { ...MACHINE, name: "<img src=x onerror=alert(1)>", arch: "arm64" },
    });

    const page = await (await cloud.call(`/pair?code=${started.body.code}`, { cookie })).text();

    expect(page).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(page).not.toContain("<img");
    expect(page).toContain("<td>build-box.local</td>");
    expect(page).toContain("<td>linux</td>");
    expect(page).toContain("<td>arm64</td>");
    expect(page).toContain('data-endpoint="/v1/environments/pair/approve"');
  });

  test("/pair offers no Approve button when no pending pairing matches, and counts the miss as a wrong code", async () => {
    cloud = await bootCloud();
    const { cookie, sessionToken } = await cloud.signIn("alice");
    const started = await cloud.json(PairStartResponse, "/v1/environments/pair/start", {
      body: MACHINE,
    });

    const missing = await (await cloud.call("/pair?code=ZZZZ-ZZZZ", { cookie })).text();
    for (let attempt = 1; attempt < 10; attempt += 1) {
      await cloud.call("/pair?code=ZZZZ-ZZZZ", { cookie });
    }
    const locked = await cloud.call("/v1/environments/pair/approve", {
      body: { code: started.body.code },
      token: sessionToken,
    });
    const lockedPage = await (
      await cloud.call(`/pair?code=${started.body.code}`, { cookie })
    ).text();

    expect(missing).toContain("No pending pairing matches that code");
    expect(missing).not.toContain('id="approve"');
    expect(missing).not.toContain("<script");
    expect(locked.status).toBe(429);
    expect(lockedPage).toContain("Too many wrong codes");
    expect(lockedPage).not.toContain("build-box.local");
  });

  test("/pair escapes what it echoes and ignores a malformed code", async () => {
    cloud = await bootCloud();

    const page = await (await cloud.call('/pair?code=<script>alert("x")</script>')).text();

    expect(page).not.toContain("alert(");
    expect(page).toContain('name="code"');
  });

  test("unknown paths answer 404 and count as route other", async () => {
    cloud = await bootCloud();

    const missing = await cloud.call("/v1/nothing-here/abc123");
    const metrics = await (await cloud.call("/metrics")).text();

    expect(missing.status).toBe(404);
    expect(metrics).toContain('scuttle_http_requests_total{route="other",status="404"} 1');
    expect(metrics).not.toContain("abc123");
  });
});

describe("logging", () => {
  test("never writes a token to the server output", async () => {
    const output = captureOutput();
    try {
      cloud = await bootCloud();
      const { sessionToken } = await cloud.signIn("alice");
      const { environmentId, machineToken } = await cloud.pairMachine(sessionToken);
      await cloud.call(`/v1/environments/${environmentId}/heartbeat`, {
        body: {},
        token: machineToken,
      });
      await cloud.call("/v1/auth/device/poll", { body: { deviceCode: "scd_bogus-device-code-1" } });
      await cloud.call("/v1/auth/github/callback?code=github-down&state=x");
      await cloud.call("/v1/auth/logout", { method: "POST", token: sessionToken });
      await Effect.runPromise(Effect.logError("capture probe"));
    } finally {
      output.restore();
    }

    expect(output.text()).toContain("capture probe");
    expect(output.text()).not.toMatch(/sc[smpd]_[A-Za-z0-9_-]{8,}/);
  });
});
