import { describe, expect, test } from "bun:test";
import {
  type FieldWrite,
  fieldWriteDisplay,
  fieldWriteRequest,
  fieldWriteSynced,
  reduceFieldWrite,
} from "../src/state/index.ts";
import {
  type Check,
  checkAlwaysReachable,
  explore,
  type Model,
  ModelViolation,
} from "../src/state/modelCheck.ts";

type V = "a" | "b" | "c";
const VALUES: ReadonlyArray<V> = ["a", "b", "c"];
const MAX_INTENTS = 3;
const MAX_EXTERNAL = 1;

type Msg =
  | { readonly kind: "ack"; readonly seq: number; readonly value: V; readonly version: number }
  | { readonly kind: "nack"; readonly seq: number }
  | { readonly kind: "push"; readonly value: V; readonly version: number };

type EnvEvent =
  | { readonly kind: "intent"; readonly value: V }
  | { readonly kind: "external"; readonly value: V }
  | { readonly kind: "serverAccept"; readonly index: number }
  | { readonly kind: "serverReject"; readonly index: number }
  | { readonly kind: "deliver"; readonly index: number }
  | { readonly kind: "timeout" };

interface Env {
  readonly log: ReadonlyArray<V>;
  readonly wire: ReadonlyArray<{ readonly seq: number; readonly value: V }>;
  readonly inbox: ReadonlyArray<Msg>;
  readonly intents: number;
  readonly externals: number;
  readonly delivered: number;
  readonly lastIntent: V | null;
}

const sorted = <T>(items: ReadonlyArray<T>): T[] =>
  items.toSorted((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));

const without = <T>(items: ReadonlyArray<T>, index: number): T[] =>
  items.filter((_, i) => i !== index);

const version = (n: number) => `v${n}`;

const START: Env = {
  log: ["a"],
  wire: [],
  inbox: [],
  intents: 0,
  externals: 0,
  delivered: 0,
  lastIntent: null,
};

const envEvents = (env: Env, timeoutEnabled: boolean): EnvEvent[] => [
  ...(env.intents < MAX_INTENTS ? VALUES.map((value) => ({ kind: "intent", value }) as const) : []),
  ...(env.externals < MAX_EXTERNAL
    ? VALUES.map((value) => ({ kind: "external", value }) as const)
    : []),
  ...env.wire.flatMap((_, index) => [
    { kind: "serverAccept", index } as const,
    { kind: "serverReject", index } as const,
  ]),
  ...env.inbox.map((_, index) => ({ kind: "deliver", index }) as const),
  ...(timeoutEnabled ? [{ kind: "timeout" } as const] : []),
];

/** The server side: applies writes in any order and answers in any order. */
const stepEnv = (env: Env, event: EnvEvent): Env => {
  switch (event.kind) {
    case "intent":
      return { ...env, intents: env.intents + 1, lastIntent: event.value };
    case "external": {
      const log = [...env.log, event.value];
      const push: Msg = { kind: "push", value: event.value, version: log.length - 1 };
      return { ...env, log, externals: env.externals + 1, inbox: sorted([...env.inbox, push]) };
    }
    case "serverAccept": {
      const request = env.wire[event.index];
      if (request === undefined) return env;
      const log = [...env.log, request.value];
      const ack: Msg = {
        kind: "ack",
        seq: request.seq,
        value: request.value,
        version: log.length - 1,
      };
      return {
        ...env,
        log,
        wire: without(env.wire, event.index),
        inbox: sorted([...env.inbox, ack]),
      };
    }
    case "serverReject": {
      const request = env.wire[event.index];
      if (request === undefined) return env;
      const nack: Msg = { kind: "nack", seq: request.seq };
      return { ...env, wire: without(env.wire, event.index), inbox: sorted([...env.inbox, nack]) };
    }
    case "deliver": {
      const message = env.inbox[event.index];
      const delivered = message !== undefined && message.kind !== "nack" ? message.version : -1;
      return {
        ...env,
        inbox: without(env.inbox, event.index),
        delivered: Math.max(env.delivered, delivered),
      };
    }
    case "timeout":
      return env;
  }
};

const newestDelivered = (env: Env): V => env.log[env.delivered] ?? "a";

const pendingOnWire = (env: Env, seq: number) =>
  env.wire.some((request) => request.seq === seq) ||
  env.inbox.some((message) => message.kind !== "push" && message.seq === seq);

describe("FieldWrite<V> model", () => {
  interface S {
    readonly fw: FieldWrite<V>;
    readonly env: Env;
  }

  const toFieldEvent = (s: S, event: EnvEvent) => {
    if (event.kind === "intent") return { kind: "intent", value: event.value } as const;
    if (event.kind === "timeout") return { kind: "timeout", seq: s.fw.seq } as const;
    if (event.kind !== "deliver") return null;
    const message = s.env.inbox[event.index];
    if (message === undefined) return null;
    if (message.kind === "nack")
      return { kind: "nack", seq: message.seq, error: "rejected" } as const;
    const truth = { value: message.value, version: version(message.version) };
    return message.kind === "ack"
      ? ({ kind: "ack", seq: message.seq, truth } as const)
      : ({ kind: "push", truth } as const);
  };

  const model: Model<S, EnvEvent> = {
    initial: [{ fw: fieldWriteSynced({ value: "a", version: version(0) }), env: START }],
    events: (s) => envEvents(s.env, s.fw.kind === "writing"),
    step: (s, event) => {
      const fieldEvent = toFieldEvent(s, event);
      const fw = fieldEvent === null ? s.fw : reduceFieldWrite(s.fw, fieldEvent);
      const env = stepEnv(s.env, event);
      const request = fieldWriteRequest(s.fw, fw);
      return {
        fw,
        env: request === null ? env : { ...env, wire: sorted([...env.wire, request]) },
      };
    },
  };

  const checks: ReadonlyArray<Check<S, EnvEvent>> = [
    {
      kind: "state",
      name: "truth is always the newest server value delivered, whatever order replies arrive in",
      holds: ({ fw, env }) =>
        fw.truth.version === version(env.delivered) && fw.truth.value === newestDelivered(env),
    },
    {
      kind: "state",
      name: "while a write is pending the UI shows the newest intent",
      holds: ({ fw, env }) => fw.kind !== "writing" || fieldWriteDisplay(fw) === env.lastIntent,
    },
    {
      kind: "state",
      name: "a pending write always has its request or reply on the wire (no stuck writing)",
      holds: ({ fw, env }) => fw.kind !== "writing" || pendingOnWire(env, fw.seq),
    },
    {
      kind: "state",
      name: "with no write pending the UI shows the newest server value (no clobbered push)",
      holds: ({ fw, env }) =>
        fw.kind === "writing" || fieldWriteDisplay(fw) === newestDelivered(env),
    },
    {
      kind: "step",
      name: "a nack or timeout never rewrites truth",
      holds: (before, event, after) =>
        (event.kind !== "timeout" &&
          !(event.kind === "deliver" && before.env.inbox[event.index]?.kind === "nack")) ||
        after.fw.truth === before.fw.truth,
    },
    {
      kind: "step",
      name: "truth's version never goes backwards",
      holds: (before, _event, after) => after.fw.truth.version >= before.fw.truth.version,
    },
  ];

  test("every reachable state keeps truth and overlay apart and can settle", () => {
    const graph = explore(model, checks);
    const liveness = "liveness: synced or failed is reachable from every state";
    checkAlwaysReachable(graph, liveness, ({ fw }) => fw.kind !== "writing");
    console.log(
      `[model] FieldWrite: ${graph.nodes.size} states, ${graph.transitions} transitions; proved: ${[...checks.map((c) => c.name), liveness].join("; ")}`,
    );
    expect(graph.nodes.size).toBeGreaterThan(1_000);
  });

  test("an intent made mid-flight is coalesced and sent after the current request settles", () => {
    let fw = fieldWriteSynced<V>({ value: "a", version: version(0) });
    fw = reduceFieldWrite(fw, { kind: "intent", value: "b" });
    fw = reduceFieldWrite(fw, { kind: "intent", value: "c" });
    fw = reduceFieldWrite(fw, { kind: "intent", value: "a" });
    expect(fw).toMatchObject({
      kind: "writing",
      seq: 1,
      sent: "b",
      queued: { kind: "some", value: "a" },
    });
    const next = reduceFieldWrite(fw, { kind: "nack", seq: 1, error: "offline" });
    expect(fieldWriteRequest(fw, next)).toEqual({ seq: 2, value: "a" });
  });
});

describe("naive whole-object snapshot rollback", () => {
  interface Naive {
    readonly display: V;
    readonly version: number;
    readonly snapshot: V | null;
    readonly seq: number;
  }
  interface S {
    readonly client: Naive;
    readonly env: Env;
  }

  const stepClient = (client: Naive, env: Env, event: EnvEvent): Naive => {
    if (event.kind === "intent") {
      if (client.snapshot !== null) return client;
      return { ...client, display: event.value, snapshot: client.display, seq: client.seq + 1 };
    }
    if (event.kind !== "deliver") return client;
    const message = env.inbox[event.index];
    if (message === undefined) return client;
    if (message.kind !== "nack" && message.version > client.version) {
      const settled = message.kind === "ack" && message.seq === client.seq;
      return {
        ...client,
        display: message.value,
        version: message.version,
        snapshot: settled ? null : client.snapshot,
      };
    }
    if (message.kind !== "nack" || message.seq !== client.seq || client.snapshot === null) {
      return client;
    }
    return { ...client, display: client.snapshot, snapshot: null };
  };

  const model: Model<S, EnvEvent> = {
    initial: [{ client: { display: "a", version: 0, snapshot: null, seq: 0 }, env: START }],
    events: (s) => envEvents(s.env, false),
    step: (s, event) => {
      const client = stepClient(s.client, s.env, event);
      const env = stepEnv(s.env, event);
      const sent = client.seq !== s.client.seq;
      const request = { seq: client.seq, value: client.display };
      return { client, env: sent ? { ...env, wire: sorted([...env.wire, request]) } : env };
    },
  };

  test("the model checker finds the trace where rollback clobbers a concurrent server push", () => {
    const run = () =>
      explore(model, [
        {
          kind: "state",
          name: "with no write pending the UI shows the newest server value (no clobbered push)",
          holds: ({ client, env }) =>
            client.snapshot !== null ||
            env.inbox.length > 0 ||
            client.display === newestDelivered(env),
        },
      ]);
    expect(run).toThrow(ModelViolation);
    try {
      run();
    } catch (error) {
      if (!(error instanceof ModelViolation)) throw error;
      console.log(`[model] naive snapshot rollback counterexample:\n  ${error.trace.join("\n  ")}`);
      expect(error.trace.map((step) => JSON.parse(step).kind)).toEqual([
        "intent",
        "external",
        "serverReject",
        "deliver",
        "deliver",
      ]);
    }
  });
});
