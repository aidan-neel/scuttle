import { spyOn } from "bun:test";
import {
  EnvironmentId,
  type LinkedEnvironment,
  Project,
  QueueEnvironmentMoveResult,
  SendTurnResult,
  type ServerPushEvent,
  type Thread,
  ThreadDetail,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import {
  type CloudHandler,
  call,
  json,
  makeFakeCloud,
  type RecordedCall,
  runCloudApp,
  signIn,
  standardHandler,
} from "../cloud/cloudHarness.ts";
import { withLinkedPeer } from "../cloud/linkedPeer.ts";
import { type AppServices, SONNET_4_5 } from "./appRun.ts";
import { waitUntil } from "./wait.ts";

export const PROMPT = "Wire the parser into the build";

const WORKSTATION: LinkedEnvironment = {
  id: EnvironmentId.make("env-ws"),
  name: "workstation",
  hostname: "ws.local",
  os: "linux",
  arch: "x64",
  scuttleVersion: "1.0.0",
  status: "online",
  localServer: "up",
  lastSeenAt: "2026-12-07T00:00:00Z",
  createdAt: "2026-12-01T00:00:00Z",
};

export const linkedEnvironments = () => json({ environments: [WORKSTATION] });

const isEnvironmentList = (entry: RecordedCall) =>
  new URL(entry.url).pathname === "/v1/environments";

/**
 * Answers the nth call (1-based) that lists linked environments with `answer`, and every other
 * call with the workstation. Lets a test hold or fail one lookup of a move.
 */
export const environmentLookups = (
  answer: (call: number) => Response | Promise<Response> | undefined = () => undefined,
) => {
  let count = 0;
  const handler: CloudHandler = (entry) => {
    if (!isEnvironmentList(entry)) return standardHandler(entry);
    count += 1;
    return answer(count) ?? linkedEnvironments();
  };

  return {
    handler,
    /** Resolves once `n` lookups have reached the fake cloud. */
    reached: (n: number) => Effect.promise(() => waitUntil(() => count >= n)),
  };
};

/** A lookup answer that waits until `open` runs, then answers with `then`. */
export const heldLookup = (then: () => Response = linkedEnvironments) => {
  const gate = Promise.withResolvers<void>();
  return { response: gate.promise.then(then), open: () => gate.resolve() };
};

const LIST_CACHE_STEP_MS = 60_000;

/** A clock that moves past the machine list cache on every read, so each lookup reaches the fake cloud. */
const steppingClock = () => {
  let ticks = 0;

  return () => new Date(++ticks * LIST_CACHE_STEP_MS);
};

export const runLinked = (
  dataDir: string,
  body: (events: ServerPushEvent[]) => Effect.Effect<void, unknown, AppServices>,
  handler: CloudHandler = environmentLookups().handler,
  dbPath?: string,
): Promise<void> =>
  runCloudApp(
    {
      dataDir,
      dbPath,
      fake: makeFakeCloud(withLinkedPeer(WORKSTATION, handler)),
      cloudNow: steppingClock(),
    },
    (events) =>
      Effect.gen(function* () {
        yield* signIn;
        yield* body(events);
      }),
  );

/**
 * Holds each turn open until `release` runs, so moves can be picked mid-turn. Each turn then
 * completes, or fails when `ending` is "failed".
 */
export const holdTurns = (ending: "completed" | "failed" = "completed") => {
  const gate = Promise.withResolvers<void>();
  const runTurn = spyOn(claudeAdapter, "runTurn").mockImplementation(
    async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
      input.emit({ kind: "session", providerSessionId: "claude-sess-1" });
      await Promise.race([
        gate.promise,
        new Promise((resolve) => input.signal?.addEventListener("abort", resolve)),
      ]);
      if (ending === "failed") throw new Error("The provider is overloaded.");
      return { finalText: "Wired the parser.", providerSessionId: "claude-sess-1" };
    },
  );

  return { release: () => gate.resolve(), runTurn };
};

export const restoreTurns = () => {
  (claudeAdapter.runTurn as { mockRestore?: () => void }).mockRestore?.();
};

const decodeProject = Schema.decodeUnknownSync(Project);
const decodeDetail = Schema.decodeUnknownSync(ThreadDetail);
const decodeMoveResult = Schema.decodeUnknownSync(QueueEnvironmentMoveResult);
const decodeSendResult = Schema.decodeUnknownSync(SendTurnResult);
const decodeRefusal = Schema.decodeUnknownSync(Schema.Struct({ error: Schema.String }));

export const startRunningThread = (path: string) =>
  Effect.gen(function* () {
    const project = decodeProject((yield* call("POST", "/api/projects", { path })).body);
    const created = yield* call("POST", "/api/threads", {
      projectId: project.id,
      prompt: PROMPT,
      runtime: "local",
      branch: "main",
      modelSelection: SONNET_4_5,
    });

    return decodeDetail(created.body).thread;
  });

const postMove = (threadId: string, targetEnvironmentId: string | null) =>
  call("POST", `/api/threads/${threadId}/environment-move`, { targetEnvironmentId });

/** Picks a machine for the thread and expects the server to take the pick. */
export const pickEnvironment = (threadId: string, targetEnvironmentId: string | null) =>
  Effect.map(postMove(threadId, targetEnvironmentId), (response) => ({
    status: response.status,
    result: decodeMoveResult(response.body),
  }));

/** Picks a machine for the thread and expects the server to refuse the pick. */
export const refusedPick = (threadId: string, targetEnvironmentId: string | null) =>
  Effect.map(postMove(threadId, targetEnvironmentId), (response) => ({
    status: response.status,
    error: decodeRefusal(response.body).error,
  }));

export const sendMessage = (threadId: string, prompt: string, mode?: "queue") =>
  Effect.map(call("POST", `/api/threads/${threadId}/turns`, { prompt, mode }), (response) =>
    decodeSendResult(response.body),
  );

export const readDetail = (threadId: string) =>
  Effect.map(call("GET", `/api/threads/${threadId}`), (response) => decodeDetail(response.body));

export const awaitThread = (
  events: ReadonlyArray<ServerPushEvent>,
  match: (thread: Thread) => boolean,
) =>
  Effect.promise(() =>
    waitUntil(() =>
      events.some((event) => event.kind === "thread.upserted" && match(event.thread)),
    ),
  );
