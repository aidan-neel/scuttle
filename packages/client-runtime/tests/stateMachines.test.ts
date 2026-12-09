import { describe, expect, test } from "bun:test";
import {
  closedMenu,
  idleResource,
  isResourceInFlight,
  type Location,
  type LocationEvent,
  locationRequest,
  locationSendTarget,
  locationSettled,
  type Menu,
  type MenuEvent,
  reduceLocation,
  reduceMenu,
  reduceResource,
  type Resource,
  type ResourceEvent,
  resourceRequestStarted,
  resourceValue,
} from "../src/state/index.ts";
import {
  type Check,
  checkAlwaysReachable,
  explore,
  type Model,
  ModelViolation,
  type StateGraph,
} from "../src/state/modelCheck.ts";

type V = "a" | "b" | "c";
const VALUES: ReadonlyArray<V> = ["a", "b", "c"];

const without = <T>(items: ReadonlyArray<T>, index: number): T[] =>
  items.filter((_, i) => i !== index);

const canonical = <T>(items: ReadonlyArray<T>): T[] =>
  items.toSorted((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));

const report = <S, E>(name: string, graph: StateGraph<S, E>, proved: ReadonlyArray<string>) => {
  console.log(
    `[model] ${name}: ${graph.nodes.size} states, ${graph.transitions} transitions; proved: ${proved.join("; ")}`,
  );
};

const names = <S, E>(checks: ReadonlyArray<Check<S, E>>, liveness: string) => [
  ...checks.map((check) => check.name),
  liveness,
];

describe("Resource<V> model", () => {
  const MAX_SEQ = 4;
  interface S {
    readonly r: Resource<V>;
    readonly net: ReadonlyArray<number>;
    readonly loaded: boolean;
  }
  const respondsTo = (event: ResourceEvent<V>) =>
    event.kind === "resolved" || event.kind === "rejected" ? event.seq : null;

  const model: Model<S, ResourceEvent<V>> = {
    initial: [{ r: idleResource, net: [], loaded: false }],
    events: ({ r, net }) => [
      ...(r.seq < MAX_SEQ
        ? [
            { kind: "request" } as const,
            { kind: "invalidate" } as const,
            ...VALUES.map((value) => ({ kind: "patch", value }) as const),
          ]
        : []),
      { kind: "evict" },
      ...VALUES.map((value) => ({ kind: "set", value }) as const),
      ...net.flatMap((seq) => [
        ...VALUES.map((value) => ({ kind: "resolved", seq, value }) as const),
        { kind: "rejected", seq, error: "offline" } as const,
      ]),
      ...Array.from({ length: r.seq }, (_, i) => i + 1)
        .filter((seq) => !net.includes(seq))
        .map((seq) => ({ kind: "resolved", seq, value: "c" }) as const),
    ],
    step: (state, event) => {
      const r = reduceResource(state.r, event);
      const answered = respondsTo(event);
      const net = state.net.filter((seq) => seq !== answered);
      return {
        r,
        net: resourceRequestStarted(state.r, r) ? canonical([...net, r.seq]) : net,
        loaded: event.kind !== "evict" && (state.loaded || resourceValue(r) !== undefined),
      };
    },
  };

  const checks: ReadonlyArray<Check<S, ResourceEvent<V>>> = [
    {
      kind: "state",
      name: "no stuck loading: an in-flight request always has its response pending",
      holds: ({ r, net }) => !isResourceInFlight(r) || net.includes(r.seq),
    },
    {
      kind: "state",
      name: "loaded data is never dropped by errors or invalidation, only by evict",
      holds: ({ r, loaded }) => !loaded || resourceValue(r) !== undefined,
    },
    {
      kind: "step",
      name: "a response to any request but the one in flight changes nothing",
      holds: (before, event, after) => {
        const seq = respondsTo(event);
        if (seq === null || (isResourceInFlight(before.r) && before.r.seq === seq)) return true;
        return after.r === before.r;
      },
    },
    {
      kind: "step",
      name: "invalidating mid-flight refetches exactly once after the response",
      holds: (before, event, after) =>
        !isResourceInFlight(before.r) ||
        !before.r.dirty ||
        event.kind !== "resolved" ||
        event.seq !== before.r.seq ||
        (after.r.kind === "revalidating" && after.r.seq === before.r.seq + 1 && !after.r.dirty),
    },
    {
      kind: "step",
      name: "a stale response to a dirty revalidation never erases the newer patched value",
      holds: (before, event, after) =>
        before.r.kind !== "revalidating" ||
        !before.r.dirty ||
        event.kind !== "resolved" ||
        event.seq !== before.r.seq ||
        (after.r.kind === "revalidating" && after.r.value === before.r.value),
    },
    {
      kind: "step",
      name: "a push delta during a fetch forces a refetch, since the response may predate it",
      holds: (before, event, after) =>
        event.kind !== "patch" ||
        !isResourceInFlight(before.r) ||
        (isResourceInFlight(after.r) && after.r.dirty),
    },
    {
      kind: "step",
      name: "a failed refresh keeps showing the cached value",
      holds: (before, event, after) =>
        event.kind !== "rejected" ||
        resourceValue(before.r) === undefined ||
        resourceValue(after.r) === resourceValue(before.r),
    },
  ];

  test("every reachable state satisfies the safety invariants and can settle", () => {
    const graph = explore(model, checks);
    const liveness = "liveness: a settled (not in-flight) state is reachable from every state";
    checkAlwaysReachable(graph, liveness, ({ r }) => !isResourceInFlight(r));
    report("Resource", graph, names(checks, liveness));
    expect(graph.nodes.size).toBeGreaterThan(100);
  });
});

describe("Menu model", () => {
  type E =
    | { readonly kind: "menu"; readonly event: MenuEvent }
    | { readonly kind: "data"; readonly event: ResourceEvent<V> };
  interface S {
    readonly menu: Menu;
    readonly data: Resource<V>;
  }
  const model: Model<S, E> = {
    initial: [{ menu: closedMenu, data: idleResource }],
    events: ({ data }) => [
      ...(
        [
          { kind: "press" },
          { kind: "openChange", open: true },
          { kind: "openChange", open: false },
          { kind: "select" },
          { kind: "dismiss" },
        ] as const
      ).map((event) => ({ kind: "menu", event }) as const),
      ...(
        [
          ...(data.seq < 3 ? [{ kind: "request" } as const, { kind: "invalidate" } as const] : []),
          { kind: "evict" },
          { kind: "resolved", seq: data.seq, value: "a" },
          { kind: "rejected", seq: data.seq, error: "offline" },
        ] as const
      ).map((event) => ({ kind: "data", event }) as const),
    ],
    step: (state, e) =>
      e.kind === "menu"
        ? { ...state, menu: reduceMenu(state.menu, e.event) }
        : { ...state, data: reduceResource(state.data, e.event) },
  };
  const checks: ReadonlyArray<Check<S, E>> = [
    {
      kind: "step",
      name: "pressing a closed trigger opens the menu in the same transition, whatever the data",
      holds: (before, e, after) =>
        e.kind !== "menu" ||
        e.event.kind !== "press" ||
        before.menu.kind === "open" ||
        after.menu.kind === "open",
    },
    {
      kind: "step",
      name: "data events never open, close, or gate the menu",
      holds: (before, e, after) => e.kind !== "data" || after.menu === before.menu,
    },
    {
      kind: "step",
      name: "menu events never touch cached data",
      holds: (before, e, after) => e.kind !== "menu" || after.data === before.data,
    },
  ];

  test("opening never waits on data", () => {
    const graph = explore(model, checks);
    checkAlwaysReachable(
      graph,
      "liveness: the menu can always close",
      (s) => s.menu.kind === "closed",
    );
    checkAlwaysReachable(
      graph,
      "liveness: the menu can always open",
      (s) => s.menu.kind === "open",
    );
    report("Menu", graph, names(checks, "liveness: open and closed always reachable"));
  });
});

describe("Location model", () => {
  type L = "local" | "wt1" | "wt2";
  const PLACES: ReadonlyArray<L> = ["local", "wt1", "wt2"];
  type Msg = LocationEvent<L>;
  type E =
    | { readonly kind: "switch"; readonly to: L }
    | { readonly kind: "external"; readonly to: L }
    | { readonly kind: "serverApply"; readonly index: number }
    | { readonly kind: "serverReject"; readonly index: number }
    | { readonly kind: "deliver"; readonly index: number };
  interface S {
    readonly loc: Location<L>;
    readonly wire: ReadonlyArray<{ readonly seq: number; readonly to: L }>;
    readonly inbox: ReadonlyArray<Msg>;
    readonly server: L;
    readonly version: number;
    readonly switches: number;
    readonly externals: number;
  }

  const model: Model<S, E> = {
    initial: [
      {
        loc: locationSettled<L>({ value: "local", version: "v0" }),
        wire: [],
        inbox: [],
        server: "local",
        version: 0,
        switches: 0,
        externals: 0,
      },
    ],
    events: (s) => [
      ...(s.switches < 3 ? PLACES.map((to) => ({ kind: "switch", to }) as const) : []),
      ...(s.externals < 1 ? PLACES.map((to) => ({ kind: "external", to }) as const) : []),
      ...s.wire.flatMap((_, index) => [
        { kind: "serverApply", index } as const,
        { kind: "serverReject", index } as const,
      ]),
      ...s.inbox.map((_, index) => ({ kind: "deliver", index }) as const),
    ],
    step: (s, event) => {
      const advance = (loc: Location<L>, rest: Omit<S, "loc">): S => {
        const request = locationRequest(s.loc, loc);
        return {
          ...rest,
          loc,
          wire: request === null ? rest.wire : canonical([...rest.wire, request]),
        };
      };
      switch (event.kind) {
        case "switch":
          return advance(reduceLocation(s.loc, event), { ...s, switches: s.switches + 1 });
        case "external":
          return {
            ...s,
            server: event.to,
            version: s.version + 1,
            externals: s.externals + 1,
            inbox: canonical([
              ...s.inbox,
              { kind: "push", at: { value: event.to, version: `v${s.version + 1}` } },
            ]),
          };
        case "serverApply":
        case "serverReject": {
          const request = s.wire[event.index];
          if (request === undefined) return s;
          const applied = event.kind === "serverApply";
          const version = applied ? s.version + 1 : s.version;
          const reply: Msg = applied
            ? { kind: "ack", seq: request.seq, at: { value: request.to, version: `v${version}` } }
            : { kind: "nack", seq: request.seq, error: "dirty worktree" };
          return {
            ...s,
            version,
            server: applied ? request.to : s.server,
            wire: without(s.wire, event.index),
            inbox: canonical([...s.inbox, reply]),
          };
        }
        case "deliver": {
          const message = s.inbox[event.index];
          if (message === undefined) return s;
          return advance(reduceLocation(s.loc, message), {
            ...s,
            inbox: without(s.inbox, event.index),
          });
        }
      }
    },
  };

  const checks: ReadonlyArray<Check<S, E>> = [
    {
      kind: "state",
      name: "switches are serialized: at most one switch request or reply exists at a time",
      holds: ({ wire, inbox }) => wire.length + inbox.filter((m) => m.kind !== "push").length <= 1,
    },
    {
      kind: "state",
      name: "nothing may be sent to the checkout while a switch is in flight",
      holds: ({ loc }) => loc.kind !== "switching" || locationSendTarget(loc) === null,
    },
    {
      kind: "state",
      name: "once the wire is quiet, the client's location matches the server's",
      holds: ({ loc, wire, inbox, server }) =>
        wire.length > 0 || inbox.length > 0 || loc.kind === "switching" || loc.at.value === server,
    },
  ];

  test("location switches serialize and never allow stale sends", () => {
    const graph = explore(model, checks);
    const liveness = "liveness: settled or failed is reachable from every state";
    checkAlwaysReachable(graph, liveness, ({ loc }) => loc.kind !== "switching");
    report("Location", graph, names(checks, liveness));
  });
});

describe("model checker self-test", () => {
  test("a Resource that accepts stale responses is caught with its shortest trace", () => {
    const sloppy = <T>(state: Resource<T>, event: ResourceEvent<T>): Resource<T> =>
      event.kind === "resolved" && isResourceInFlight(state)
        ? { kind: "ready", seq: state.seq, value: event.value, stale: false, error: null }
        : reduceResource(state, event);
    const graph = () =>
      explore<Resource<V>, ResourceEvent<V>>(
        {
          initial: [idleResource],
          events: (r) =>
            r.seq < 3
              ? [{ kind: "request" }, { kind: "resolved", seq: r.seq - 1, value: "b" }]
              : [],
          step: sloppy,
        },
        [
          {
            kind: "step",
            name: "stale responses change nothing",
            holds: (before, event, after) =>
              event.kind !== "resolved" ||
              !isResourceInFlight(before) ||
              event.seq === before.seq ||
              after === before,
          },
        ],
      );
    expect(graph).toThrow(ModelViolation);
  });
});
