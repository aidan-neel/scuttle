import type {
  ModelSelection,
  ServerPushEvent,
  ThreadRuntime,
  TurnStatus,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { waitUntil } from "./wait.ts";

type AppLayer = ReturnType<typeof makeAppLayer>;
export type AppServices = Layer.Success<AppLayer>;
export type AppRuntime = ManagedRuntime.ManagedRuntime<AppServices, Layer.Error<AppLayer>>;

export const SONNET_4_5 = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-sonnet-4-5",
};
export const GPT_5_CODEX = {
  providerId: ProviderId.make("codex"),
  providerKind: "codex" as const,
  model: "gpt-5-codex",
};

/** Runs `body` on a fresh app (in-memory by default) and hands it every event the app pushes. */
export const runApp = async <E>(
  body: (events: ServerPushEvent[], runtime: AppRuntime) => Effect.Effect<void, E, AppServices>,
  layer: AppLayer = makeAppLayer({ dbPath: ":memory:" }),
) => {
  const runtime = ManagedRuntime.make(layer);
  const events: ServerPushEvent[] = [];
  try {
    await runtime.runPromise(
      Effect.gen(function* () {
        const unsubscribe = (yield* EventBus.EventBus).subscribe((event) => events.push(event));
        yield* body(events, runtime).pipe(Effect.ensuring(Effect.sync(unsubscribe)));
      }),
    );
  } finally {
    await runtime.dispose();
  }
};

/** Creates a project on `path` and returns it with the agent the project seeds. */
export const createProjectAgent = (path: string, name: string) =>
  Effect.gen(function* () {
    const project = yield* (yield* ProjectService.ProjectService).create({ path, name });
    const agents = yield* (yield* AgentService.AgentService).list();
    return { project, agent: agents.find((agent) => agent.projectId === project.id)! };
  });

/** Creates a project on `path` and starts a thread on `main` with `prompt` as its first turn. */
export const startThread = (
  path: string,
  name: string,
  prompt: string,
  options: {
    readonly runtime?: ThreadRuntime;
    readonly modelSelection?: ModelSelection;
    readonly worktreeBranch?: string;
  } = {},
) =>
  Effect.gen(function* () {
    const project = yield* (yield* ProjectService.ProjectService).create({ path, name });
    const created = yield* (yield* ThreadService.ThreadService).create({
      projectId: project.id,
      prompt,
      runtime: options.runtime ?? "local",
      branch: "main",
      modelSelection: options.modelSelection ?? SONNET_4_5,
      ...(options.worktreeBranch === undefined ? {} : { worktreeBranch: options.worktreeBranch }),
    });
    return { project, ...created };
  });

type TurnMatch = { readonly id: string } | { readonly userMessage: string };

export const findTurn = (
  events: ReadonlyArray<ServerPushEvent>,
  match: TurnMatch,
  status: TurnStatus = "completed",
) =>
  events.find(
    (event): event is Extract<ServerPushEvent, { kind: "turn.upserted" }> =>
      event.kind === "turn.upserted" &&
      event.turn.status === status &&
      ("id" in match ? event.turn.id === match.id : event.turn.userMessage === match.userMessage),
  )?.turn;

export const awaitTurn = (
  events: ReadonlyArray<ServerPushEvent>,
  match: TurnMatch,
  status: TurnStatus = "completed",
) => Effect.promise(() => waitUntil(() => findTurn(events, match, status) !== undefined));

export const awaitDelegation = (events: ReadonlyArray<ServerPushEvent>, delegationId: string) =>
  Effect.promise(() =>
    waitUntil(() =>
      events.some(
        (event) =>
          event.kind === "agent.delegation.upserted" &&
          event.delegation.id === delegationId &&
          event.delegation.status === "completed",
      ),
    ),
  );

/** Sends a request, with `body` as JSON when given, straight to the HTTP route handler. */
export const apiRequest = (method: string, path: string, body?: unknown) => {
  const url = `http://127.0.0.1${path}`;
  const init: RequestInit =
    body === undefined
      ? { method }
      : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  return handleApiRequest(new Request(url, init), new URL(url));
};
