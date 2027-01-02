import { afterEach, expect, it, spyOn } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  EnvironmentId,
  FleetEnvironmentList,
  MoveThreadEnvironmentResult,
  type ServerPushEvent,
  SshEnvironment,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { handleApiRequest } from "../../../src/httpRoutes.ts";
import { ModelStackSyncService } from "../../../src/cloud/ModelStackSyncService.ts";
import { claudeAdapter } from "../../../src/providers/claudeAdapter.ts";
import { makeAppLayer, startScuttleServer } from "../../../src/server.ts";
import { EnvironmentDirectory } from "../../../src/services/environment/EnvironmentDirectory.ts";
import { EnvironmentTransport } from "../../../src/services/environment/remote/EnvironmentTransport.ts";
import { initialProbingSnapshot } from "../../../src/services/providerConfigHelpers.ts";
import { ProjectService } from "../../../src/services/ProjectService.ts";
import { ThreadService } from "../../../src/services/ThreadService.ts";
import { apiRequest, SONNET_4_5 } from "../../support/appRun.ts";
import { useTempDirs } from "../../support/tempDirs.ts";
import { waitUntil } from "../../support/wait.ts";
import { makeFakeSshHost, sshFailure } from "./fakeSshHost.ts";
import { signedInFetch } from "../../support/signedIn.ts";

const cleanup: Array<() => void | Promise<void>> = [];

afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.();
});

const dirs = useTempDirs();

const config = (name: string) => {
  const dataDir = dirs.make(`scuttle-ssh-${name}-`);

  return {
    host: "127.0.0.1",
    port: 0,
    dbPath: join(dataDir, "test.sqlite"),
    dataDir,
    seedCwdProject: false,
    cloud: { url: "http://127.0.0.1:9" },
  };
};

/** A signed-out server here and another one on the SSH host. */
const setup = async ({ idleTimeoutMs }: { readonly idleTimeoutMs?: number } = {}) => {
  const remote = await startScuttleServer(config("remote"));
  cleanup.push(remote.stop);
  const host = makeFakeSshHost({ port: remote.port, token: remote.authToken });
  const sshConfigPath = join(dirs.make("scuttle-ssh-config-"), "config");
  const runtime = ManagedRuntime.make(
    makeAppLayer(config("local"), undefined, undefined, undefined, {
      sshEnvironmentOptions: {
        runner: host.runner,
        spawnSsh: host.spawnSsh,
        sshConfigPath,
        idleTimeoutMs,
      },
    }),
  );
  cleanup.push(() => runtime.dispose());

  const api = async (method: string, path: string, body?: unknown) => {
    const response = await runtime.runPromise(apiRequest(method, path, body));
    if (response === null) throw new Error(`No route for ${method} ${path}.`);
    return response;
  };
  const fleet = async () =>
    Schema.decodeUnknownSync(FleetEnvironmentList)(
      await (await api("GET", "/api/environments")).json(),
    );
  const connect = async (options: { readonly connectOnDemand?: boolean } = {}) => {
    const response = await api("POST", "/api/ssh-environments", {
      label: "Devbox",
      target: "dev@devbox",
      ...options,
    });
    expect(response.status).toBe(201);
    const { environment } = Schema.decodeUnknownSync(SshEnvironment)(await response.json());
    await waitUntil(async () => (await fleet()).environments[0]?.connection.kind === "connected");
    return environment.id;
  };

  return { remote, host, sshConfigPath, run: runtime.runPromise, api, fleet, connect };
};

it("lists, resolves and proxies an SSH host without a Scuttle Connect account", async () => {
  const { api, fleet, connect, run } = await setup();
  const id = await connect();

  expect(await fleet()).toMatchObject({
    environments: [
      {
        isSelf: false,
        environment: { id, name: "Devbox", status: "online" },
        connection: { kind: "connected", route: "ssh" },
      },
    ],
  });
  const directory = await run(EnvironmentDirectory);
  expect(await run(directory.resolve(id))).toEqual({ id, name: "Devbox" });
  expect((await run(directory.list())).environments.map((entry) => entry.id)).toEqual([id]);
  expect(await run(Effect.flip(directory.resolve(EnvironmentId.make("ssh_gone"))))).toMatchObject({
    reason: "not-linked",
  });

  const project = await api("POST", `/api/environments/${id}/proxy/api/projects`, {
    path: dirs.make("scuttle-ssh-project-"),
  });
  expect(project.status).toBe(201);
  const nested = await api("GET", `/api/environments/${id}/proxy/api/ssh-environments`);
  expect(nested.status).toBe(403);
});

it("streams events from an SSH host and resumes after the tunnel drops", async () => {
  const { remote, host, connect, run } = await setup();
  const id = await connect();
  const transport = await run(EnvironmentTransport);
  const events: ServerPushEvent[] = [];
  let opened = 0;
  const unsubscribe = await run(
    transport.subscribe(id, {
      onEvent: (event) => events.push(event),
      onOpen: () => {
        opened++;
      },
    }),
  );
  const publish = (enabled: boolean) =>
    signedInFetch(remote)(`${remote.url}/api/model-tiers/enabled`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
  const changes = () => events.filter((event) => event.kind === "modelTiers.updated").length;

  await waitUntil(() => opened === 1);
  await publish(true);
  await waitUntil(() => changes() === 1);

  host.dropTunnels();
  await waitUntil(() => opened === 2, 15_000);
  await publish(false);
  await waitUntil(() => changes() === 2);
  unsubscribe();
}, 30_000);

it("leaves an on-demand host asleep for lists, reads, streams and settings sync, and wakes it to act", async () => {
  const { remote, host, api, fleet, connect, run } = await setup({ idleTimeoutMs: 1_000 });
  const id = await connect({ connectOnDemand: true });
  const transport = await run(EnvironmentTransport);
  const sync = await run(ModelStackSyncService);
  let opened = 0;
  const subscribe = () =>
    run(
      transport.subscribe(id, {
        onOpen: () => {
          opened++;
        },
      }),
    );
  const unsubscribe = await subscribe();
  await waitUntil(() => opened === 1);
  await signedInFetch(remote)(`${remote.url}/api/model-tiers/enabled`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: true }),
  });

  const proxied = `/api/environments/${id}/proxy/api`;
  const passive = async () => {
    await run(sync.reconcile());
    await run(sync.pushGlobal());
    return (await fleet()).environments[0];
  };
  await waitUntil(async () => (await passive())?.connection.kind === "idle");
  const logins = host.logins.length;

  for (const end = Date.now() + 3_000; Date.now() < end; await Bun.sleep(200)) {
    expect(await passive()).toMatchObject({
      environment: { status: "idle" },
      connection: { kind: "idle" },
    });
    expect((await api("GET", `${proxied}/workspace`)).status).toBe(503);
  }
  expect(host.logins).toHaveLength(logins);
  expect(host.openTunnels()).toBe(0);

  unsubscribe();
  const project = { path: dirs.make("scuttle-ssh-wake-") };
  expect((await api("POST", `${proxied}/projects`, project)).status).toBe(201);
  expect(host.logins).toHaveLength(logins + 1);
  expect((await api("GET", `${proxied}/workspace`)).status).toBe(200);
  cleanup.push(await subscribe());
  await waitUntil(() => opened === 2);
}, 30_000);

it("moves a thread to an SSH host and back", async () => {
  const probe = spyOn(claudeAdapter, "probe").mockImplementation((provider) =>
    Effect.succeed({ ...initialProbingSnapshot(provider), status: "ready", models: [] }),
  );
  const turn = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({
    finalText: "Parsed.",
  }));
  cleanup.push(() => {
    probe.mockRestore();
    turn.mockRestore();
  });
  const { api, connect, run } = await setup();
  const id = await connect();
  const project = await run((await run(ProjectService)).ensureScratch({}));
  const thread = await run(
    (await run(ThreadService)).createIdle({
      projectId: project.id,
      title: "Parser",
      modelSelection: SONNET_4_5,
      runtime: "local",
      branch: "main",
      interactionMode: "default",
      runtimeMode: "approval-required",
    }),
  );
  const move = async (targetEnvironmentId: EnvironmentId | null) => {
    const response = await api("POST", `/api/threads/${thread.id}/handoff-environment`, {
      targetEnvironmentId,
    });
    if (!response.ok) throw new Error(await response.text());
    return Schema.decodeUnknownSync(MoveThreadEnvironmentResult)(await response.json()).thread;
  };

  const away = await move(id);
  expect(away.environment).toEqual({ id, name: "Devbox" });
  expect(
    (await api("GET", `/api/environments/${id}/proxy/api/threads/${away.remoteThreadId}`)).status,
  ).toBe(200);

  const back = await move(null);
  expect(back.id).toBe(thread.id);
  expect(back.environment).toBeUndefined();
}, 30_000);

it("reads the ssh config again on every request for suggestions", async () => {
  const { api, sshConfigPath } = await setup();
  const suggestions = async () =>
    (await (await api("GET", "/api/ssh-environments/config-hosts")).json()) as unknown;

  expect(await suggestions()).toEqual({ hosts: [] });
  writeFileSync(sshConfigPath, "Host gpu\n  User dev\n");
  expect(await suggestions()).toEqual({ hosts: [{ alias: "gpu", address: "dev@gpu" }] });
});

it("maps failures to HTTP statuses and only trusts Scuttle's own origin", async () => {
  const { api, host, run } = await setup();
  host.answerFacts(sshFailure("dev@devbox: Permission denied (publickey)."));

  const refused = await api("POST", "/api/ssh-environments", { label: "x", target: "dev@devbox" });
  expect(refused.status).toBe(502);
  expect(await refused.text()).toContain("Permission denied");
  const option = { label: "x", target: "-oProxyCommand=touch /tmp/x" };
  expect((await api("POST", "/api/ssh-environments", option)).status).toBe(400);
  expect((await api("DELETE", "/api/ssh-environments/ssh_gone")).status).toBe(404);
  expect((await api("POST", "/api/ssh-environments/ssh_gone/reconnect")).status).toBe(404);

  const url = new URL("http://127.0.0.1/api/ssh-environments");
  const foreign = new Request(url.href, { headers: { origin: "https://untrusted.test" } });
  expect((await run(handleApiRequest(foreign, url)))?.status).toBe(403);
});

it("wakes an idle SSH host to browse its folders", async () => {
  const { api, connect, fleet, host } = await setup({ idleTimeoutMs: 100 });
  const id = await connect({ connectOnDemand: true });
  await waitUntil(async () => (await fleet()).environments[0]?.connection.kind === "idle");
  const logins = host.logins.length;
  const path = dirs.make("scuttle-ssh-browse-");
  const response = await api(
    "GET",
    `/api/fs/list?environmentId=${id}&${new URLSearchParams({ path })}`,
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ path, entries: [] });
  expect(host.logins.length).toBeGreaterThan(logins);
}, 15000);
