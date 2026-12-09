import { describe, expect, test } from "bun:test";
import {
  type Create,
  type CreateEvent,
  createDraft,
  createRequest,
  reduceCreate,
  reduceRemoval,
  type Removal,
  type RemovalEvent,
  removalPresent,
  removalVisible,
} from "../src/state/index.ts";
import { type Check, checkAlwaysReachable, explore, type Model } from "../src/state/modelCheck.ts";

type V = "a" | "b" | "c";

const without = <T>(items: ReadonlyArray<T>, index: number): T[] =>
  items.filter((_, i) => i !== index);

const sorted = <T>(items: ReadonlyArray<T>): T[] =>
  items.toSorted((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));

const report = (name: string, states: number, transitions: number, proved: ReadonlyArray<string>) =>
  console.log(
    `[model] ${name}: ${states} states, ${transitions} transitions; proved: ${proved.join("; ")}`,
  );

describe("Removal<V> model", () => {
  type Msg = RemovalEvent<V>;
  type E =
    | { readonly kind: "remove" }
    | { readonly kind: "externalEdit"; readonly value: V }
    | { readonly kind: "externalDelete" }
    | { readonly kind: "serverAccept"; readonly index: number }
    | { readonly kind: "serverReject"; readonly index: number }
    | { readonly kind: "deliver"; readonly index: number };
  interface S {
    readonly r: Removal<V>;
    readonly wire: ReadonlyArray<number>;
    readonly inbox: ReadonlyArray<Msg>;
    readonly deleted: boolean;
    readonly removes: number;
    readonly edits: number;
    readonly seen: { readonly value: V; readonly version: string };
  }

  const model: Model<S, E> = {
    initial: [
      {
        r: removalPresent<V>({ value: "a", version: "v0" }),
        wire: [],
        inbox: [],
        deleted: false,
        removes: 0,
        edits: 0,
        seen: { value: "a", version: "v0" },
      },
    ],
    events: (s) => [
      ...(s.removes < 3 ? [{ kind: "remove" } as const] : []),
      ...(s.edits < 2 && !s.deleted
        ? (["b", "c"] as const).map((value) => ({ kind: "externalEdit", value }) as const)
        : []),
      ...(s.deleted ? [] : [{ kind: "externalDelete" } as const]),
      ...s.wire.flatMap((_, index) => [
        { kind: "serverAccept", index } as const,
        { kind: "serverReject", index } as const,
      ]),
      ...s.inbox.map((_, index) => ({ kind: "deliver", index }) as const),
    ],
    step: (s, event) => {
      switch (event.kind) {
        case "remove": {
          const r = reduceRemoval(s.r, event);
          const sent = r.kind === "removing" && s.r.kind !== "removing";
          return {
            ...s,
            r,
            removes: s.removes + 1,
            wire: sent ? sorted([...s.wire, r.seq]) : s.wire,
          };
        }
        case "externalEdit":
          return {
            ...s,
            edits: s.edits + 1,
            inbox: sorted([
              ...s.inbox,
              { kind: "push", entity: { value: event.value, version: `v${s.edits + 1}` } },
            ]),
          };
        case "externalDelete":
          return { ...s, deleted: true, inbox: sorted([...s.inbox, { kind: "serverDeleted" }]) };
        case "serverAccept": {
          const seq = s.wire[event.index] ?? 0;
          const replies: Msg[] = [
            { kind: "ack", seq },
            ...(s.deleted ? [] : [{ kind: "serverDeleted" } as const]),
          ];
          return {
            ...s,
            deleted: true,
            wire: without(s.wire, event.index),
            inbox: sorted([...s.inbox, ...replies]),
          };
        }
        case "serverReject": {
          const seq = s.wire[event.index] ?? 0;
          const nack: Msg = { kind: "nack", seq, error: "forbidden" };
          return { ...s, wire: without(s.wire, event.index), inbox: sorted([...s.inbox, nack]) };
        }
        case "deliver": {
          const message = s.inbox[event.index];
          if (message === undefined) return s;
          const newer = message.kind === "push" && message.entity.version > s.seen.version;
          return {
            ...s,
            r: reduceRemoval(s.r, message),
            inbox: without(s.inbox, event.index),
            seen: newer ? message.entity : s.seen,
          };
        }
      }
    },
  };

  const checks: ReadonlyArray<Check<S, E>> = [
    {
      kind: "state",
      name: "the entity is hidden the moment removal starts",
      holds: ({ r }) => r.kind !== "removing" || removalVisible(r) === null,
    },
    {
      kind: "state",
      name: "a removal in flight always has its request or reply on the wire",
      holds: (s) => {
        if (s.r.kind !== "removing") return true;
        const seq = s.r.seq;
        return (
          s.wire.includes(seq) ||
          s.inbox.some((m) => (m.kind === "ack" || m.kind === "nack") && m.seq === seq)
        );
      },
    },
    {
      kind: "state",
      name: "a restored entity shows the newest server value, not a stale snapshot",
      holds: (s) => removalVisible(s.r) === null || removalVisible(s.r) === s.seen.value,
    },
    {
      kind: "step",
      name: "a server delete wins from every state",
      holds: (before, event, after) =>
        event.kind !== "deliver" ||
        before.inbox[event.index]?.kind !== "serverDeleted" ||
        after.r.kind === "removed",
    },
    {
      kind: "step",
      name: "removed is final",
      holds: (before, _event, after) => before.r.kind !== "removed" || after.r.kind === "removed",
    },
  ];

  test("removal hides optimistically, restores on failure, and yields to server deletes", () => {
    const graph = explore(model, checks);
    const liveness = "liveness: a settled (not removing) state is reachable from every state";
    checkAlwaysReachable(graph, liveness, ({ r }) => r.kind !== "removing");
    report("Removal", graph.nodes.size, graph.transitions, [
      ...checks.map((c) => c.name),
      liveness,
    ]);
  });
});

describe("Create<I, R> model", () => {
  type I = "x" | "y";
  type Msg = CreateEvent<I, string>;
  type E =
    | { readonly kind: "edit"; readonly input: I }
    | { readonly kind: "submit" }
    | {
        readonly kind: "serverCreate";
        readonly index: number;
        readonly reply: "ok" | "lost" | "reject";
      }
    | { readonly kind: "serverFinish"; readonly index: number; readonly ok: boolean }
    | { readonly kind: "deliver"; readonly index: number };
  type Request = { readonly kind: "create" | "finish"; readonly id: string };
  interface S {
    readonly c: Create<I, string>;
    readonly wire: ReadonlyArray<Request>;
    readonly inbox: ReadonlyArray<Msg>;
    readonly entities: Readonly<Record<string, number>>;
    readonly edits: number;
    readonly submits: number;
    readonly typed: I;
  }

  const model: Model<S, E> = {
    initial: [
      {
        c: createDraft<I>("x", "id0"),
        wire: [],
        inbox: [],
        entities: {},
        edits: 0,
        submits: 0,
        typed: "x",
      },
    ],
    events: (s): E[] => [
      ...(s.edits < 2 && (s.c.kind === "draft" || s.c.kind === "rejected")
        ? (["x", "y"] as const).map((input) => ({ kind: "edit", input }) as const)
        : []),
      ...(s.submits < 3 ? [{ kind: "submit" } as const] : []),
      ...s.wire.flatMap((request, index): E[] =>
        request.kind === "create"
          ? (["ok", "lost", "reject"] as const).map(
              (reply) => ({ kind: "serverCreate", index, reply }) as const,
            )
          : [true, false].map((ok) => ({ kind: "serverFinish", index, ok }) as const),
      ),
      ...s.inbox.map((_, index) => ({ kind: "deliver", index }) as const),
    ],
    step: (s, event) => {
      const send = (c: Create<I, string>, extra: Partial<S>): S => {
        const request = createRequest(s.c, c);
        const wire =
          request === null ? s.wire : sorted([...s.wire, { kind: request, id: c.clientRequestId }]);
        return { ...s, ...extra, c, wire };
      };
      switch (event.kind) {
        case "edit":
          return send(
            reduceCreate(s.c, {
              kind: "edit",
              input: event.input,
              clientRequestId: `id${s.edits + 1}`,
            }),
            {
              edits: s.edits + 1,
              typed: event.input,
            },
          );
        case "submit":
          return send(reduceCreate(s.c, event), { submits: s.submits + 1 });
        case "serverCreate": {
          const request = s.wire[event.index];
          if (request === undefined) return s;
          const created = event.reply !== "reject";
          const entities = created
            ? { ...s.entities, [request.id]: s.entities[request.id] ?? 1 }
            : s.entities;
          const reply: Msg =
            event.reply === "ok"
              ? { kind: "created", clientRequestId: request.id, result: `entity:${request.id}` }
              : { kind: "createFailed", clientRequestId: request.id, error: "unreachable" };
          return {
            ...s,
            entities,
            wire: without(s.wire, event.index),
            inbox: sorted([...s.inbox, reply]),
          };
        }
        case "serverFinish": {
          const request = s.wire[event.index];
          if (request === undefined) return s;
          const reply: Msg = event.ok
            ? { kind: "finished", clientRequestId: request.id }
            : { kind: "finishFailed", clientRequestId: request.id, error: "offline" };
          return { ...s, wire: without(s.wire, event.index), inbox: sorted([...s.inbox, reply]) };
        }
        case "deliver": {
          const message = s.inbox[event.index];
          if (message === undefined) return s;
          return send(reduceCreate(s.c, message), { inbox: without(s.inbox, event.index) });
        }
      }
    },
  };

  const checks: ReadonlyArray<Check<S, E>> = [
    {
      kind: "state",
      name: "the user's input survives every state, failures included",
      holds: ({ c, typed }) => c.input === typed,
    },
    {
      kind: "state",
      name: "at most one create is on the wire per clientRequestId",
      holds: ({ wire }) => new Set(wire.map((r) => `${r.kind}:${r.id}`)).size === wire.length,
    },
    {
      kind: "step",
      name: "once the entity exists, a retry never sends another create",
      holds: (before, _event, after) =>
        createRequest(before.c, after.c) !== "create" ||
        before.c.kind === "draft" ||
        before.c.kind === "rejected",
    },
    {
      kind: "step",
      name: "a retry after an ambiguous failure reuses the clientRequestId, so the server can dedupe it",
      holds: (before, event, after) =>
        event.kind !== "submit" ||
        before.c.kind !== "rejected" ||
        after.c.clientRequestId === before.c.clientRequestId,
    },
    {
      kind: "state",
      name: "the server holds at most one entity per clientRequestId",
      holds: ({ entities }) => Object.values(entities).every((count) => count <= 1),
    },
  ];

  test("creation never loses input and retries never duplicate", () => {
    const graph = explore(model, checks);
    const liveness =
      "liveness: draft, confirmed, rejected or createdButFailed is reachable from every state";
    checkAlwaysReachable(
      graph,
      liveness,
      ({ c }) => c.kind !== "pending" && c.kind !== "finishing",
    );
    report("Create", graph.nodes.size, graph.transitions, [...checks.map((c) => c.name), liveness]);
  });

  test("a retry after createdButFailed only redoes the follow-up", () => {
    const failed = reduceCreate(
      reduceCreate(reduceCreate(createDraft<I>("x", "id0"), { kind: "submit" }), {
        kind: "created",
        clientRequestId: "id0",
        result: "entity:id0",
      }),
      { kind: "finishFailed", clientRequestId: "id0", error: "offline" },
    );
    expect(failed.kind).toBe("createdButFailed");
    const retried = reduceCreate(failed, { kind: "submit" });
    expect(createRequest(failed, retried)).toBe("finish");
    expect(retried).toMatchObject({ kind: "finishing", input: "x", result: "entity:id0" });
  });
});
