import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type CloudAgent,
  type CloudGlobalAgentContext,
  type CloudThread,
  type CloudTurn,
  PutCloudGlobalAgentContextRequest,
  strictParseOptions,
  SwapCloudEnvironmentRequest,
  SyncCloudAgentsRequest,
  SyncCloudThreadsRequest,
  UpdateCloudAgentRequest,
  UpdateCloudThreadRequest,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  CLOUD_URL,
  type CloudHandler,
  json,
  makeFakeCloud,
  standardHandler,
} from "./cloudHarness.ts";

export const pair = (dir: string, environmentId: string) => {
  writeFileSync(
    join(dir, "cloud.json"),
    JSON.stringify({
      environmentId,
      environmentName: environmentId,
      server: CLOUD_URL,
      machineToken: "fake-machine-token",
    }),
  );
};

export const makeFleetCloud = () => {
  const agents = new Map<string, CloudAgent>();
  const threads = new Map<string, CloudThread>();
  const turns = new Map<string, CloudTurn>();
  let context: CloudGlobalAgentContext = { content: "", updatedAt: null };
  const online = new Set<string>();
  let clock = Date.now();
  const stamp = () => {
    clock = Math.max(clock + 1, Date.now());

    return new Date(clock).toISOString();
  };

  const handler: CloudHandler = (call) => {
    const { pathname: path } = new URL(call.url);
    const syncedAt = stamp();
    const newer = <A extends { readonly bindingVersion: number; readonly updatedAt: string }>(
      current: A | undefined,
      incoming: A,
    ) =>
      !current ||
      current.bindingVersion < incoming.bindingVersion ||
      (current.bindingVersion === incoming.bindingVersion &&
        Date.parse(current.updatedAt) <= Date.parse(incoming.updatedAt));
    const parse = <A>(schema: Schema.Decoder<A>) =>
      Schema.decodeUnknownSync(schema)(JSON.parse(call.body ?? "{}"), strictParseOptions);

    if (path === "/v1/environments")
      return json({
        environments: [...online].map((id) => ({
          id,
          name: id,
          hostname: id + ".local",
          os: "linux",
          arch: "x64",
          scuttleVersion: "0.2.0",
          status: "online",
          localServer: "up",
          relayConnected: true,
          lastSeenAt: syncedAt,
          createdAt: syncedAt,
        })),
      });
    if (path.includes("/proxy/api/")) return json({ ok: true });

    if (path === "/v1/global-agent-context") {
      if (call.method === "PUT") {
        const input = parse(PutCloudGlobalAgentContextRequest);
        context = { content: input.content, updatedAt: input.updatedAt ?? syncedAt };
      }

      return json(context);
    }
    if (path === "/v1/agents/sync" || path === "/v1/agents") {
      if (call.method === "POST") {
        for (const a of parse(SyncCloudAgentsRequest).agents) {
          if (newer(agents.get(a.id), a)) agents.set(a.id, a);
        }
      }

      return json({ agents: [...agents.values()], syncedAt });
    }
    if (path === "/v1/threads/sync" || path === "/v1/threads") {
      if (call.method === "POST") {
        const batch = parse(SyncCloudThreadsRequest);
        for (const t of batch.threads) {
          if (newer(threads.get(t.id), t)) threads.set(t.id, t);
        }
        for (const t of batch.turns ?? []) turns.set(t.turnId, t);
      }

      return json({ threads: [...threads.values()], syncedAt });
    }

    const [, , kind, id] = path.split("/");
    if (!id || (kind !== "agents" && kind !== "threads")) return standardHandler(call);
    const row = kind === "agents" ? agents.get(id) : threads.get(id);
    if (!row) return json({ error: "missing" }, 404);
    if (call.method === "GET")
      return json({ thread: row, turns: [...turns.values()].filter((t) => t.threadId === id) });
    if (call.method === "DELETE") {
      const timestamp = stamp();
      if (kind === "agents") {
        const current = agents.get(id);
        if (current) agents.set(id, { ...current, deletedAt: timestamp, updatedAt: timestamp });
      } else {
        const current = threads.get(id);
        if (current) threads.set(id, { ...current, deletedAt: timestamp, updatedAt: timestamp });
      }

      return new Response(null, { status: 204 });
    }
    if (call.method === "PATCH") {
      const timestamp = stamp();
      if (kind === "agents") {
        const current = agents.get(id);
        if (!current) return json({ error: "missing" }, 404);
        const updated = { ...current, ...parse(UpdateCloudAgentRequest), updatedAt: timestamp };
        agents.set(id, updated);

        return json(updated);
      }
      const current = threads.get(id);
      if (!current) return json({ error: "missing" }, 404);
      const updated = { ...current, ...parse(UpdateCloudThreadRequest), updatedAt: timestamp };
      threads.set(id, updated);

      return json(updated);
    }

    const input = parse(SwapCloudEnvironmentRequest);
    if (input.expectedBindingVersion && input.expectedBindingVersion !== row.bindingVersion)
      return json({ error: "stale" }, 409);

    const move = <A extends CloudAgent | CloudThread>(item: A) => ({
      ...item,
      environmentId: input.targetEnvironmentId,
      environmentName: input.targetEnvironmentName ?? input.targetEnvironmentId,
      bindingVersion: item.bindingVersion + 1,
      updatedAt: syncedAt,
      cwd: input.targetCwd ?? item.cwd,
    });
    if ("primaryThreadId" in row) {
      agents.set(id, move(row));
      const thread = threads.get(row.primaryThreadId);
      if (thread) threads.set(thread.id, move(thread));
    } else threads.set(id, move(row));

    return json(move(row));
  };
  const fake = makeFakeCloud(handler);

  return { fake, handler, agents, threads, turns, online, context: () => context };
};
