import { Database } from "bun:sqlite";
import { spyOn } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EnvironmentId, ThreadDetail } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { startTunnel } from "../../src/cloud/ConnectTunnel.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { startScuttleServer } from "../../src/server.ts";
import { initialProbingSnapshot } from "../../src/services/providerConfigHelpers.ts";
import { FORGE_ACCOUNTS_FILE } from "../../src/services/gitForge/forgeAccounts.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { SONNET_4_5 } from "../support/appRun.ts";
import { githubAccount } from "../support/githubPrHttpHarness.ts";
import { removeDir } from "../support/removeDir.ts";
import { waitUntil } from "../support/wait.ts";
import { aId, bId, fakeRelay, machineToken, serverConfig, setSession } from "./twoServerHarness.ts";
import { signedInFetch } from "../support/signedIn.ts";

interface RunningTurn {
  readonly input: HarnessTurnInput;
  readonly finish: (result: HarnessTurnResult) => void;
}

const decodeRpc = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({
      isError: Schema.Boolean,
      structuredContent: Schema.optionalKey(Schema.Unknown),
      content: Schema.Array(Schema.Struct({ text: Schema.String })),
    }),
  }),
);
const decodeDelegation = Schema.decodeUnknownSync(
  Schema.Struct({ delegationId: Schema.String, childThreadId: Schema.String }),
);

/** Turns whose prompt holds this word run until the test finishes them. */
export const HOLD = "HOLD";

/** Calls a Scuttle tool as the session of `turn`. */
export const callTool = async (
  turn: HarnessTurnInput,
  name: string,
  args: Record<string, unknown>,
) => {
  const mcp = turn.mcpServer;
  if (!mcp) throw new Error("The turn has no Scuttle tools.");
  const response = await fetch(mcp.url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: mcp.authorizationHeader },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const { result } = decodeRpc(await response.json());
  if (result.isError) throw new Error(result.content[0]?.text);

  return result.structuredContent;
};

/** Raises a permission prompt in a running turn. The result resolves with the picked option. */
export const askPermission = (turn: HarnessTurnInput, title: string) => {
  const decision = Promise.withResolvers<string>();
  turn.emit({
    kind: "approval.requested",
    requestId: crypto.randomUUID(),
    approvalKind: "permission",
    title,
    command: "git push --force origin feature",
    options: [
      { id: "allow", label: "Allow" },
      { id: "deny", label: "Deny" },
    ],
    resolve: ({ optionId }) => decision.resolve(optionId),
  });

  return decision.promise;
};

const startMachine = async (
  relay: ReturnType<typeof fakeRelay>,
  root: string,
  machine: {
    readonly id: EnvironmentId;
    readonly name: string;
    readonly signedIn: boolean;
    readonly reachable: boolean;
  },
) => {
  const dataDir = mkdtempSync(join(root, `${machine.name}-`));
  const creds = {
    server: relay.url,
    environmentId: machine.id,
    environmentName: machine.name,
    machineToken,
  };
  writeFileSync(join(dataDir, "cloud.json"), JSON.stringify(creds));
  writeFileSync(join(dataDir, FORGE_ACCOUNTS_FILE), JSON.stringify([githubAccount()]));
  if (machine.signedIn) await Effect.runPromise(setSession(relay.url, dataDir));

  const start = async () => {
    const server = await startScuttleServer({ ...serverConfig(dataDir, relay.url) });
    // Only a machine that stays reachable has a tunnel. The other one can only dial out.
    const closeTunnel = machine.reachable
      ? startTunnel(creds, server.url, () => server.authToken)
      : null;
    if (closeTunnel) await waitUntil(() => relay.connected(machine.id));

    return {
      url: server.url,
      authToken: server.authToken,
      stop: async () => {
        closeTunnel?.();
        await server.stop();
      },
    };
  };
  let server: Awaited<ReturnType<typeof start>> | null = await start();
  const db = new Database(join(dataDir, "test.sqlite"));
  const stop = async () => {
    await server?.stop();
    server = null;
  };
  const post = async (path: string, body: unknown) => {
    if (!server) throw new Error(`${machine.name} is stopped.`);
    const response = await signedInFetch(server)(server.url + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
  };

  return {
    db,
    post,
    get: async (path: string): Promise<unknown> => {
      if (!server) throw new Error(`${machine.name} is stopped.`);
      return (await signedInFetch(server)(server.url + path)).json();
    },
    remove: async (path: string) => {
      if (!server) throw new Error(`${machine.name} is stopped.`);
      const response = await signedInFetch(server)(server.url + path, { method: "DELETE" });
      if (!response.ok) throw new Error(await response.text());
    },
    url: () => server?.url ?? "",
    thread: (id: ThreadId) => readThreadById(db, id),
    stop,
    start: async () => {
      server = await start();
    },
    restart: async () => {
      await stop();
      server = await start();
    },
    dispose: async () => {
      await stop();
      db.close();
    },
  };
};

export type Machine = Awaited<ReturnType<typeof startMachine>>;

export const cId = EnvironmentId.make("env_c");

/**
 * Two complete servers. The laptop is signed in and can only dial out, so the workstation reaches
 * it only through the connection the laptop keeps open.
 */
export const movedLeadHarness = async (options: { readonly homeserver?: boolean } = {}) => {
  const turns: RunningTurn[] = [];
  const probe = spyOn(claudeAdapter, "probe").mockImplementation((config) =>
    Effect.succeed({ ...initialProbingSnapshot(config), status: "ready", models: [] }),
  );
  const runTurn = spyOn(claudeAdapter, "runTurn").mockImplementation((input) => {
    const gate = Promise.withResolvers<HarnessTurnResult>();
    turns.push({ input, finish: gate.resolve });
    input.signal.addEventListener("abort", () => gate.resolve({ interrupted: true }));
    if (!input.prompt.includes(HOLD)) gate.resolve({ finalText: "Done." });

    return gate.promise;
  });

  const root = mkdtempSync(join(tmpdir(), "scuttle-moved-lead-"));
  const relay = fakeRelay();
  const workstation = await startMachine(relay, root, {
    id: bId,
    name: "workstation",
    signedIn: options.homeserver === true,
    reachable: true,
  });
  const laptop = await startMachine(relay, root, {
    id: aId,
    name: "laptop",
    signedIn: true,
    reachable: options.homeserver === true,
  });
  /** A third machine. With it, every machine can reach the others by itself. */
  const homeserver = options.homeserver
    ? await startMachine(relay, root, {
        id: cId,
        name: "homeserver",
        signedIn: true,
        reachable: true,
      })
    : null;

  const turnsOn = (machine: Machine, threadId: string) =>
    turns.filter(
      ({ input }) =>
        input.mcpServer?.threadId === threadId && input.mcpServer.url.startsWith(machine.url()),
    );

  /** Starts a turn on the lead and returns it, so a test can use tools as the lead. */
  const leadTurn = async (machine: Machine, threadId: string, prompt = "Look around") => {
    const before = turnsOn(machine, threadId).length;
    const sent = await machine.post(`/api/threads/${threadId}/turns`, { prompt });
    if (sent.status !== 201) throw new Error(JSON.stringify(sent.body));
    await waitUntil(() => turnsOn(machine, threadId).length > before);

    return turnsOn(machine, threadId).at(-1)!;
  };

  const createLead = async (machine: Machine, prompt = "Ship the parser") => {
    const project = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(
      (await machine.post("/api/projects/scratch", {})).body,
    );
    const created = await machine.post("/api/threads", {
      projectId: project.id,
      prompt,
      runtime: "local",
      branch: "main",
      modelSelection: SONNET_4_5,
      runtimeMode: "full-access",
    });

    return Schema.decodeUnknownSync(ThreadDetail)(created.body).thread;
  };

  /** Queues a message behind the lead's running turn. */
  const enqueue = async (machine: Machine, threadId: string, prompt: string) => {
    const sent = await machine.post(`/api/threads/${threadId}/turns`, { prompt, mode: "queue" });
    Schema.decodeUnknownSync(Schema.Struct({ kind: Schema.Literal("queued") }))(sent.body);
  };

  const isIdle = (machine: Machine, id: ThreadId) => machine.thread(id)?.status.kind === "idle";

  /** Starts a worker from the lead's latest turn. It runs until the test finishes its turn. */
  const delegate = async (
    machine: Machine,
    leadId: string,
    worker: Record<string, unknown> = {},
  ) => {
    const session = turnsOn(machine, leadId).at(-1);
    if (!session) throw new Error("The lead has no turn to delegate from.");
    const known = new Set(turns);
    const started = decodeDelegation(
      await callTool(session.input, "scuttle_delegate_task", {
        title: "Fix the lexer",
        brief: `${HOLD}: fix the lexer`,
        runtime: "local",
        providerId: SONNET_4_5.providerId,
        model: SONNET_4_5.model,
        ...worker,
      }),
    );
    const workerTurn = () => turns.find((turn) => !known.has(turn));
    await waitUntil(() => workerTurn() !== undefined);

    return { ...started, turn: workerTurn()! };
  };

  /** A lead on `machine` with one running worker. */
  const leadWithWorker = async (machine: Machine, worker?: Record<string, unknown>) => {
    const lead = await createLead(machine);
    await waitUntil(() => isIdle(machine, lead.id) && turnsOn(machine, lead.id).length > 0);

    return { lead, ...(await delegate(machine, lead.id, worker)) };
  };

  return {
    laptop,
    workstation,
    homeserver,
    relay,
    turns,
    turnsOn,
    leadTurn,
    enqueue,
    createLead,
    delegate,
    leadWithWorker,
    isIdle,
    wakeups: (machine: Machine, threadId: string) =>
      turnsOn(machine, threadId).filter(({ input }) => input.prompt.includes("Scuttle woke you:")),
    move: (machine: Machine, threadId: string, input: Record<string, unknown>) =>
      machine.post(`/api/threads/${threadId}/environment-move`, input),
    [Symbol.asyncDispose]: async () => {
      for (const turn of turns) turn.finish({ interrupted: true });
      await laptop.dispose();
      await workstation.dispose();
      await homeserver?.dispose();
      relay.stop();
      runTurn.mockRestore();
      probe.mockRestore();
      removeDir(root);
    },
  };
};
