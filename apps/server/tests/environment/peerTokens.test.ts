import { expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { createToken } from "../../src/auth/secretToken.ts";
import { PEER_TOKEN_PATH } from "../../src/auth/serverToken.ts";
import { cloudStatePath, makeStateStore } from "../../src/cloud/cloudStateStore.ts";
import { defaultServerConfig } from "../../src/config.ts";
import { makeRemoteAccess } from "../../src/services/environment/remote/remoteAccess.ts";
import { makeTransportRace } from "../../src/services/environment/remote/transportRace.ts";
import { CLOUD_URL, SESSION_TOKEN } from "../cloud/cloudHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";
import { bId, linkedEnvironment, setSession } from "./twoServerHarness.ts";

const dirs = useTempDirs();
const direct = "http://100.64.0.4:4310";
const relay = `${CLOUD_URL}/v1/environments/${bId}/proxy`;
const peer = { ...linkedEnvironment(bId), reachability: direct };

const health = () =>
  Response.json({
    status: "ok",
    service: "scuttle",
    version: "0.7.2",
    uptimeMs: 1,
    databaseReady: true,
    timestamp: new Date().toISOString(),
    linkedEnvironment: { id: bId, name: "test" },
  });

it("reads a peer's token through the relay, then goes direct, and renews a refused one", async () => {
  const dataDir = dirs.make("scuttle-peer-");
  await Effect.runPromise(setSession(CLOUD_URL, dataDir));
  const config = defaultServerConfig({ dataDir, dbPath: ":memory:", cloud: { url: CLOUD_URL } });
  const access = makeRemoteAccess(makeStateStore(cloudStatePath(dataDir)), config);

  let token = createToken();
  const reads: Array<string | null> = [];
  const directAuth: Array<string | null> = [];
  const race = makeTransportRace({
    access,
    fetch: async (url, init) => {
      const authorization = new Headers(init.headers).get("authorization");
      if (url === relay + PEER_TOKEN_PATH) {
        reads.push(authorization);
        return Response.json({ token });
      }
      if (url.startsWith(relay)) return health();
      directAuth.push(authorization);
      return authorization === `Bearer ${token}` ? health() : new Response(null, { status: 401 });
    },
  });
  const route = async () => (await Effect.runPromise(race(peer))).route;
  const becomesDirect = () => waitUntil(async () => (await route()) === "direct");

  expect(await route()).toBe("relay");
  await becomesDirect();
  expect(reads).toEqual([`Bearer ${SESSION_TOKEN}`]);

  token = createToken();
  expect(await route()).toBe("relay");
  await becomesDirect();
  expect(reads).toHaveLength(2);
  expect(directAuth).not.toContain(`Bearer ${SESSION_TOKEN}`);
});
