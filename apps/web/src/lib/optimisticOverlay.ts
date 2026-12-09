import {
  type FieldWrite,
  type FieldWriteEvent,
  fieldWriteDisplay,
  fieldWriteRequest,
  fieldWriteSynced,
  reduceFieldWrite,
  reduceRemoval,
  type Removal,
  removalPresent,
  type Versioned,
} from "@scuttle/client-runtime";

/** Fields to change; an `undefined` value removes an optional field. */
export type Patch<T> = { readonly [K in keyof T]?: T[K] | undefined };

type MutablePatch<T> = { [K in keyof T]?: T[K] | undefined };

export const applyPatch = <T extends object>(entity: T, patch: Patch<T>): T => {
  const next = { ...entity };
  for (const key in patch) {
    const value = patch[key];
    if (value === undefined) Reflect.deleteProperty(next, key);
    else next[key] = value;
  }
  return next;
};

const project = <T extends object>(entity: T, keys: ReadonlyArray<keyof T>): Patch<T> => {
  const patch: MutablePatch<T> = {};
  for (const key of keys) patch[key] = entity[key];
  return patch;
};

const keysOf = <T extends object>(patch: Patch<T>): Array<Extract<keyof T, string>> => {
  const keys: Array<Extract<keyof T, string>> = [];
  for (const key in patch) keys.push(key);
  return keys.toSorted();
};

const samePatch = <T>(a: Patch<T>, b: Patch<T>) => JSON.stringify(a) === JSON.stringify(b);

interface Waiter<T> {
  readonly seq: number;
  readonly resolve: (entity: T) => void;
  readonly reject: (error: unknown) => void;
}

interface Lane<T> {
  readonly order: number;
  readonly keys: ReadonlyArray<keyof T>;
  state: FieldWrite<Patch<T>>;
  request: (value: Patch<T>) => Promise<T | null>;
  waiters: Waiter<T>[];
}

interface Entry<T> {
  truth: T;
  readonly lanes: Map<string, Lane<T>>;
  removal: Removal<T> | null;
  shown: T | null;
}

export interface OverlayEngine<T> {
  readonly isEmpty: () => boolean;
  /** A server copy arrived: records it as truth and returns what to show, or null to keep it hidden. */
  readonly observe: (entity: T) => T | null;
  readonly observeDeleted: (id: string) => void;
  /**
   * Shows `patch` at once and sends it. Writes to the same lane coalesce: while one request is in
   * flight only the newest intent waits, and an ack or nack retires only this lane's overlay.
   * `request` returns the saved entity, or null when the server will push it later. Resolves with
   * the newest server copy, never with an overlay.
   */
  readonly write: (
    current: T,
    patch: Patch<T>,
    request: (value: Patch<T>) => Promise<T | null>,
    options?: { readonly lane?: string },
  ) => Promise<T>;
  /** Hides the entity at once and restores its newest server copy if `request` fails. */
  readonly remove: (current: T, request: () => Promise<void>) => Promise<void>;
}

const TIMEOUT_MS = 30_000;
let laneCounter = 0;

export function createOverlayEngine<T extends object>(adapter: {
  readonly id: (entity: T) => string;
  readonly version: (entity: T) => string;
  readonly show: (entity: T) => void;
  readonly hide?: (id: string) => void;
}): OverlayEngine<T> {
  const entries = new Map<string, Entry<T>>();
  const versioned = (entity: T): Versioned<T> => ({
    value: entity,
    version: adapter.version(entity),
  });

  const render = (entry: Entry<T>): T => {
    entry.shown = display(entry);
    return entry.shown;
  };

  const display = (entry: Entry<T>): T =>
    [...entry.lanes.values()]
      .toSorted((a, b) => a.order - b.order)
      .reduce(
        (shown, lane) =>
          lane.state.kind === "writing" ? applyPatch(shown, fieldWriteDisplay(lane.state)) : shown,
        entry.truth,
      );

  const entryFor = (current: T): Entry<T> => {
    const id = adapter.id(current);
    const existing = entries.get(id);
    if (existing !== undefined) return existing;
    const entry: Entry<T> = { truth: current, lanes: new Map(), removal: null, shown: null };
    entries.set(id, entry);
    return entry;
  };

  const cleanup = (id: string, entry: Entry<T>) => {
    for (const [key, lane] of entry.lanes) {
      if (lane.state.kind !== "writing" && lane.waiters.length === 0) entry.lanes.delete(key);
    }
    if (entry.lanes.size === 0 && entry.removal?.kind !== "removing") entries.delete(id);
  };

  const truthFor = (lane: Lane<T>, entity: T) => ({
    value: project(entity, lane.keys),
    version: adapter.version(entity),
  });

  const acceptTruth = (entry: Entry<T>, entity: T) => {
    if (adapter.version(entity) < adapter.version(entry.truth)) return;
    entry.truth = entity;
    for (const lane of entry.lanes.values()) {
      lane.state = reduceFieldWrite(
        lane.state,
        { kind: "push", truth: truthFor(lane, entity) },
        samePatch,
      );
    }
  };

  const step = (id: string, entry: Entry<T>, lane: Lane<T>, event: FieldWriteEvent<Patch<T>>) => {
    const previous = lane.state;
    lane.state = reduceFieldWrite(previous, event, samePatch);
    if (
      event.kind === "intent" &&
      previous.kind === "writing" &&
      previous.queued.kind === "some" &&
      lane.state.kind === "writing" &&
      lane.state.queued.kind === "none"
    ) {
      const nextSeq = lane.state.seq + 1;
      const activeSeq = lane.state.seq;
      lane.waiters = lane.waiters.map((waiter) =>
        waiter.seq === nextSeq ? { ...waiter, seq: activeSeq } : waiter,
      );
    }
    const settledSeq =
      event.kind === "ack" || event.kind === "nack" || event.kind === "timeout" ? event.seq : null;
    if (settledSeq !== null && previous.kind === "writing" && previous.seq === settledSeq) {
      const settled = lane.waiters.filter((waiter) => waiter.seq === settledSeq);
      lane.waiters = lane.waiters.filter((waiter) => waiter.seq !== settledSeq);
      const failure =
        event.kind === "nack" ? event.error : event.kind === "timeout" ? "timed out" : null;
      for (const waiter of settled) {
        if (failure === null) waiter.resolve(entry.truth);
        else waiter.reject(new Error(`Couldn’t save the change: ${failure}.`));
      }
    }
    const request = fieldWriteRequest(previous, lane.state);
    if (request !== null) send(id, entry, lane, request.seq, request.value);
  };

  const send = (id: string, entry: Entry<T>, lane: Lane<T>, seq: number, value: Patch<T>) => {
    const timer = setTimeout(() => {
      step(id, entry, lane, { kind: "timeout", seq });
      settle(id, entry);
    }, TIMEOUT_MS);
    lane.request(value).then(
      (saved) => {
        clearTimeout(timer);
        if (saved !== null) acceptTruth(entry, saved);
        step(id, entry, lane, { kind: "ack", seq, truth: truthFor(lane, saved ?? entry.truth) });
        settle(id, entry);
      },
      (error: unknown) => {
        clearTimeout(timer);
        const message = error instanceof Error ? error.message : "request failed";
        step(id, entry, lane, { kind: "nack", seq, error: message });
        settle(id, entry);
      },
    );
  };

  const settle = (id: string, entry: Entry<T>) => {
    if (entries.get(id) !== entry) return;
    if (entry.removal?.kind !== "removing") adapter.show(render(entry));
    cleanup(id, entry);
  };

  return {
    isEmpty: () => entries.size === 0,
    observe: (entity) => {
      const entry = entries.get(adapter.id(entity));
      // The store re-dispatching what this engine rendered is not a server copy.
      if (entry === undefined || entity === entry.shown) return entity;
      acceptTruth(entry, entity);
      if (entry.removal !== null) {
        entry.removal = reduceRemoval(entry.removal, { kind: "push", entity: versioned(entity) });
        if (entry.removal.kind === "removing") return null;
      }
      return render(entry);
    },
    observeDeleted: (id) => {
      const entry = entries.get(id);
      if (entry === undefined) return;
      entries.delete(id);
      for (const lane of entry.lanes.values()) {
        for (const waiter of lane.waiters) waiter.reject(new Error("It was deleted."));
      }
    },
    write: (current, patch, request, options) => {
      const id = adapter.id(current);
      const entry = entryFor(current);
      const keys = keysOf(patch);
      const laneKey = options?.lane ?? keys.join(",");
      const lane = entry.lanes.get(laneKey) ?? {
        order: (laneCounter += 1),
        keys,
        state: fieldWriteSynced({
          value: project(entry.truth, keys),
          version: adapter.version(entry.truth),
        }),
        request,
        waiters: [],
      };
      entry.lanes.set(laneKey, lane);
      lane.request = request;
      const promise = new Promise<T>((resolve, reject) => {
        step(id, entry, lane, { kind: "intent", value: patch });
        const state = lane.state;
        if (state.kind !== "writing") {
          resolve(entry.truth);
          return;
        }
        const seq = state.queued.kind === "some" ? state.seq + 1 : state.seq;
        lane.waiters.push({ seq, resolve, reject });
      });
      settle(id, entry);
      return promise;
    },
    remove: async (current, request) => {
      const id = adapter.id(current);
      const entry = entryFor(current);
      entry.removal = reduceRemoval(entry.removal ?? removalPresent(versioned(entry.truth)), {
        kind: "remove",
      });
      const removal = entry.removal;
      if (removal.kind !== "removing") return;
      adapter.hide?.(id);
      try {
        await request();
        entry.removal = reduceRemoval(removal, { kind: "ack", seq: removal.seq });
        entries.delete(id);
      } catch (error) {
        const message = error instanceof Error ? error.message : "request failed";
        entry.removal = reduceRemoval(removal, { kind: "nack", seq: removal.seq, error: message });
        settle(id, entry);
        throw error;
      }
    },
  };
}
