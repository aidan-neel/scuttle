import { expect, it } from "bun:test";
import { FleetEnvironmentList, type ServerPushEvent } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { EnvironmentDirectory } from "../../src/services/environment/EnvironmentDirectory.ts";
import { EnvironmentTransport } from "../../src/services/environment/remote/EnvironmentTransport.ts";
import { RemoteEnvironmentClient } from "../../src/services/environment/remote/RemoteEnvironmentClient.ts";
import { waitUntil } from "../support/wait.ts";
import { signedInFetch } from "../support/signedIn.ts";
import { aId, bId, twoServerHarness } from "./twoServerHarness.ts";

it("routes capabilities and project resolution through B's tunnel, skips self and guards fleet access", async () => {
  await using harness = await twoServerHarness();
  const { a, relay } = harness;
  const directory = await a.runtime.runPromise(EnvironmentDirectory);
  expect(await a.runtime.runPromise(directory.resolve(aId))).toBeNull();
  expect(await a.runtime.runPromise(directory.resolve(bId))).toMatchObject({ id: bId });

  const client = await a.runtime.runPromise(RemoteEnvironmentClient);
  const capabilities = await a.runtime.runPromise(
    client.getCapabilities(bId, { includeUnavailable: true }),
  );
  expect(capabilities.serverVersion).toBe("0.7.2-test-b");

  const resolved = await a.runtime.runPromise(client.resolveProject(bId, { kind: "scratch" }));
  expect(resolved).toMatchObject({ kind: "resolved", matchedBy: "scratch" });
  expect(relay.calls).toEqual([
    "GET /api/health",
    "GET /api/capabilities?includeUnavailable=true",
    "GET /api/health",
    "POST /api/projects/resolve",
  ]);

  const url = `${a.url}/api/environments`;
  const response = await fetch(url, { headers: { origin: a.url } });
  expect(response.status).toBe(200);
  const fleet = Schema.decodeUnknownSync(FleetEnvironmentList)(await response.json());
  expect(fleet.selfEnvironmentId).toBe(aId);
  expect(fleet.environments).toMatchObject([
    { isSelf: true, connection: { kind: "idle" } },
    { isSelf: false, connection: { kind: "connected", route: "relay" } },
  ]);
  expect((await fetch(url, { headers: { origin: "https://untrusted.test" } })).status).toBe(403);
}, 15000);

it("shares B's event stream until the last unsubscribe and mints a new ticket on reconnect", async () => {
  await using harness = await twoServerHarness();
  const { a, b, relay } = harness;
  const transport = await a.runtime.runPromise(EnvironmentTransport);
  const events: ServerPushEvent[] = [];
  let opened = 0;
  const subscribe = () =>
    a.runtime.runPromise(
      transport.subscribe(bId, {
        onEvent: (event) => events.push(event),
        onOpen: () => {
          opened++;
        },
      }),
    );

  expect(relay.ticketCount()).toBe(0);
  const first = await subscribe();
  const second = await subscribe();
  await waitUntil(() => opened === 2 && relay.ready() === 1);
  expect(relay.ticketCount()).toBe(1);
  expect(relay.sockets()).toBe(1);

  const publish = async (enabled: boolean) => {
    const response = await signedInFetch(b)(`${b.url}/api/model-tiers/enabled`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    expect(response.ok).toBeTrue();
  };
  const changes = () => events.filter((event) => event.kind === "modelTiers.updated");

  await publish(true);
  await waitUntil(() => changes().length === 2);
  first();
  first();
  expect(relay.sockets()).toBe(1);
  relay.disconnect();
  await waitUntil(() => opened === 3 && relay.ready() === 2);
  expect(relay.ticketCount()).toBe(2);
  await publish(false);
  await waitUntil(() => changes().length === 3);
  expect(changes()[2]?.modelTiers.enabled).toBeFalse();

  second();
  await waitUntil(() => relay.sockets() === 0);
  expect(await a.runtime.runPromise(transport.connection(bId))).toEqual({ kind: "idle" });
}, 15000);
