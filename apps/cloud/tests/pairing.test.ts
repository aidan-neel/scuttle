import { afterEach, describe, expect, test } from "bun:test";
import {
  EnvironmentId,
  EnvironmentList,
  HeartbeatResponse,
  PairApproveResponse,
  PairPollResponse,
  PairStartResponse,
} from "@scuttle/contracts";
import { type CloudHarness, MACHINE, bootCloud } from "./support/cloudHarness.ts";

let cloud: CloudHarness;

afterEach(async () => {
  await cloud.stop();
});

const startPairing = (harness: CloudHarness) =>
  harness.json(PairStartResponse, "/v1/environments/pair/start", { body: MACHINE });

describe("pairing codes", () => {
  test("pair a machine once: the token comes back on one poll and the code then stops working", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");
    const started = await startPairing(cloud);
    const poll = () =>
      cloud.json(PairPollResponse, "/v1/environments/pair/poll", {
        body: { pollSecret: started.body.pollSecret },
      });

    const pending = await poll();
    const approved = await cloud.json(PairApproveResponse, "/v1/environments/pair/approve", {
      body: { code: started.body.code, name: "Desk" },
      token: sessionToken,
    });
    const redeemed = await poll();
    const replayed = await poll();
    const reapproved = await cloud.call("/v1/environments/pair/approve", {
      body: { code: started.body.code },
      token: sessionToken,
    });

    expect(started.body.code).toMatch(/^[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/);
    expect(started.body.approveUrl).toBe(`http://cloud.test/pair?code=${started.body.code}`);
    expect(started.body.intervalSeconds).toBe(5);
    expect(pending.body.status).toBe("pending");
    expect(approved.body.environment).toMatchObject({ name: "Desk", status: "offline" });
    expect(redeemed.body).toMatchObject({ status: "approved", accountLogin: "alice" });
    expect(redeemed.body.status === "approved" ? redeemed.body.machineToken : "").toStartWith(
      "scm_",
    );
    expect(replayed.body).toEqual({ status: "expired" });
    expect(reapproved.status).toBe(404);
  });

  test("expire after 10 minutes", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");
    const started = await startPairing(cloud);

    cloud.clock.advance(10 * 60_000);
    const approved = await cloud.call("/v1/environments/pair/approve", {
      body: { code: started.body.code },
      token: sessionToken,
    });
    const polled = await cloud.json(PairPollResponse, "/v1/environments/pair/poll", {
      body: { pollSecret: started.body.pollSecret },
    });

    expect(approved.status).toBe(404);
    expect(polled.body).toEqual({ status: "expired" });
  });

  test("redeem a code approved in its last second within 5 minutes of approval, and not after", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");
    const late = await startPairing(cloud);
    const abandoned = await startPairing(cloud);
    const pollFor = (pollSecret: string) =>
      cloud.json(PairPollResponse, "/v1/environments/pair/poll", { body: { pollSecret } });

    cloud.clock.advance(10 * 60_000 - 1);
    for (const started of [late, abandoned]) {
      await cloud.call("/v1/environments/pair/approve", {
        body: { code: started.body.code },
        token: sessionToken,
      });
    }
    cloud.clock.advance(5 * 60_000 - 1);
    const redeemed = await pollFor(late.body.pollSecret);
    cloud.clock.advance(1);
    const tooLate = await pollFor(abandoned.body.pollSecret);

    expect(redeemed.body.status).toBe("approved");
    expect(tooLate.body).toEqual({ status: "expired" });
  });

  test("lock a user out with 429 after 10 wrong codes, even for a valid code", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");
    const started = await startPairing(cloud);
    const statuses: Array<number> = [];

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const wrong = await cloud.call("/v1/environments/pair/approve", {
        body: { code: attempt % 2 === 0 ? "ZZZZ-ZZZZ" : "not a code" },
        token: sessionToken,
      });
      statuses.push(wrong.status);
    }
    const locked = await cloud.call("/v1/environments/pair/approve", {
      body: { code: started.body.code },
      token: sessionToken,
    });
    cloud.clock.advance(10 * 60_000);
    const afterWindow = await cloud.call("/v1/environments/pair/approve", {
      body: { code: "ZZZZ-ZZZZ" },
      token: sessionToken,
    });

    expect(statuses).toEqual(Array.from({ length: 10 }, () => 404));
    expect(locked.status).toBe(429);
    expect(afterWindow.status).toBe(404);
  });

  test("rate-limit pair/start to 10 per minute per IP", async () => {
    cloud = await bootCloud();
    const statuses: Array<number> = [];

    for (let attempt = 0; attempt < 11; attempt += 1) {
      const started = await cloud.call("/v1/environments/pair/start", { body: MACHINE });
      statuses.push(started.status);
    }

    expect(statuses.slice(0, 10).every((status) => status === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  test("reject machine info with fields outside the contract", async () => {
    cloud = await bootCloud();

    const started = await cloud.call("/v1/environments/pair/start", {
      body: { ...MACHINE, username: "alice" },
    });

    expect(started.status).toBe(400);
  });
});

describe("environments", () => {
  test("go online on heartbeat and report the local server state", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");
    const { environmentId, machineToken } = await cloud.pairMachine(sessionToken);

    const beat = await cloud.json(
      HeartbeatResponse,
      `/v1/environments/${environmentId}/heartbeat`,
      {
        body: { localServer: "up", scuttleVersion: "0.3.0" },
        token: machineToken,
      },
    );
    const listed = await cloud.json(EnvironmentList, "/v1/environments", { token: sessionToken });
    cloud.clock.advance(90_000);
    const later = await cloud.json(EnvironmentList, "/v1/environments", { token: sessionToken });

    expect(beat.body).toEqual({
      environmentId: EnvironmentId.make(environmentId),
      status: "online",
      nextHeartbeatSeconds: 30,
    });
    expect(listed.body.environments).toHaveLength(1);
    expect(listed.body.environments[0]).toMatchObject({
      id: environmentId,
      name: "build-box",
      status: "online",
      localServer: "up",
      scuttleVersion: "0.3.0",
    });
    expect(later.body.environments[0]?.status).toBe("offline");
  });

  test("reject a heartbeat signed with another environment's machine token", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");
    const first = await cloud.pairMachine(sessionToken);
    const second = await cloud.pairMachine(sessionToken, { ...MACHINE, name: "laptop" });

    const crossed = await cloud.call(`/v1/environments/${first.environmentId}/heartbeat`, {
      body: {},
      token: second.machineToken,
    });
    const forged = await cloud.call(`/v1/environments/${first.environmentId}/heartbeat`, {
      body: {},
      token: "scm_forged-machine-token-value",
    });
    const session = await cloud.call(`/v1/environments/${first.environmentId}/heartbeat`, {
      body: {},
      token: sessionToken,
    });

    const unsigned = await fetch(
      `${cloud.handle.url}/v1/environments/${first.environmentId}/heartbeat`,
      {
        method: "POST",
        body: "not json",
      },
    );

    expect(crossed.status).toBe(404);
    expect(forged.status).toBe(401);
    expect(session.status).toBe(401);
    expect(unsigned.status).toBe(401);
  });

  test("stay invisible to other users, who can neither list nor delete them", async () => {
    cloud = await bootCloud();
    const alice = await cloud.signIn("alice");
    const bob = await cloud.signIn("bob");
    const { environmentId } = await cloud.pairMachine(alice.sessionToken);

    const bobList = await cloud.json(EnvironmentList, "/v1/environments", {
      token: bob.sessionToken,
    });
    const bobDelete = await cloud.call(`/v1/environments/${environmentId}`, {
      method: "DELETE",
      token: bob.sessionToken,
    });
    const aliceList = await cloud.json(EnvironmentList, "/v1/environments", {
      token: alice.sessionToken,
    });

    expect(bobList.body.environments).toEqual([]);
    expect(bobDelete.status).toBe(404);
    expect(aliceList.body.environments).toHaveLength(1);
  });

  test("can be revoked by their own machine token, which then stops working", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");
    const first = await cloud.pairMachine(sessionToken);
    const second = await cloud.pairMachine(sessionToken, { ...MACHINE, name: "laptop" });

    const crossDelete = await cloud.call(`/v1/environments/${first.environmentId}`, {
      method: "DELETE",
      token: second.machineToken,
    });
    const selfDelete = await cloud.call(`/v1/environments/${first.environmentId}`, {
      method: "DELETE",
      token: first.machineToken,
    });
    const beat = await cloud.call(`/v1/environments/${first.environmentId}/heartbeat`, {
      body: {},
      token: first.machineToken,
    });

    expect(crossDelete.status).toBe(404);
    expect(selfDelete.status).toBe(204);
    expect(beat.status).toBe(401);
  });

  test("can be deleted by their owner", async () => {
    cloud = await bootCloud();
    const { sessionToken } = await cloud.signIn("alice");
    const { environmentId } = await cloud.pairMachine(sessionToken);

    const deleted = await cloud.call(`/v1/environments/${environmentId}`, {
      method: "DELETE",
      token: sessionToken,
    });
    const listed = await cloud.json(EnvironmentList, "/v1/environments", {
      token: sessionToken,
    });

    expect(deleted.status).toBe(204);
    expect(listed.body.environments).toEqual([]);
  });
});
