/**
 * An explicit-state model checker: breadth-first search over every state a model can reach, so a
 * violation comes back with the shortest event trace that produces it.
 */
export interface Model<S, E> {
  readonly initial: ReadonlyArray<S>;
  readonly events: (state: S) => ReadonlyArray<E>;
  readonly step: (state: S, event: E) => S;
  readonly maxStates?: number;
}

interface Node<S, E> {
  readonly state: S;
  readonly parent: string | null;
  readonly via: E | null;
}

export interface StateGraph<S, E> {
  readonly nodes: ReadonlyMap<string, Node<S, E>>;
  readonly edges: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly transitions: number;
}

export type Check<S, E> =
  | { readonly kind: "state"; readonly name: string; readonly holds: (state: S) => boolean }
  | {
      readonly kind: "step";
      readonly name: string;
      readonly holds: (before: S, event: E, after: S) => boolean;
    };

export class ModelViolation extends Error {
  constructor(
    readonly property: string,
    readonly trace: ReadonlyArray<string>,
  ) {
    super(
      `${property} violated after ${trace.length} step(s):\n  ${trace.join("\n  ") || "(initial state)"}`,
    );
  }
}

const keyOf = (value: unknown): string => JSON.stringify(value);

const traceTo = <S, E>(nodes: ReadonlyMap<string, Node<S, E>>, key: string): string[] => {
  const trace: string[] = [];
  let node = nodes.get(key);
  while (node !== undefined && node.parent !== null) {
    trace.unshift(keyOf(node.via));
    node = nodes.get(node.parent);
  }
  return trace;
};

/** Explores every reachable state and checks each property on every state and every transition. */
export const explore = <S, E>(
  model: Model<S, E>,
  checks: ReadonlyArray<Check<S, E>> = [],
): StateGraph<S, E> => {
  const limit = model.maxStates ?? 500_000;
  const nodes = new Map<string, Node<S, E>>();
  const edges = new Map<string, string[]>();
  const queue: string[] = [];
  let transitions = 0;

  const visit = (state: S, parent: string | null, via: E | null): string => {
    const key = keyOf(state);
    if (nodes.has(key)) return key;
    nodes.set(key, { state, parent, via });
    if (nodes.size > limit)
      throw new Error(`State space exceeded ${limit} states; tighten the bounds.`);
    queue.push(key);
    for (const check of checks) {
      if (check.kind === "state" && !check.holds(state)) {
        throw new ModelViolation(check.name, traceTo(nodes, key));
      }
    }
    return key;
  };

  for (const state of model.initial) visit(state, null, null);

  for (let head = 0; head < queue.length; head += 1) {
    const key = queue[head] ?? "";
    const node = nodes.get(key);
    if (node === undefined) continue;
    const successors: string[] = [];
    for (const event of model.events(node.state)) {
      const next = model.step(node.state, event);
      transitions += 1;
      for (const check of checks) {
        if (check.kind === "step" && !check.holds(node.state, event, next)) {
          throw new ModelViolation(check.name, [...traceTo(nodes, key), keyOf(event)]);
        }
      }
      successors.push(visit(next, key, event));
    }
    edges.set(key, successors);
  }

  return { nodes, edges, transitions };
};

/** Liveness: from every reachable state, some path reaches a state where `goal` holds. */
export const checkAlwaysReachable = <S, E>(
  graph: StateGraph<S, E>,
  name: string,
  goal: (state: S) => boolean,
): void => {
  const reverse = new Map<string, string[]>();
  for (const [from, targets] of graph.edges) {
    for (const to of targets) {
      const sources = reverse.get(to) ?? [];
      sources.push(from);
      reverse.set(to, sources);
    }
  }

  const canReach = new Set<string>();
  const queue: string[] = [];
  for (const [key, node] of graph.nodes) {
    if (!goal(node.state)) continue;
    canReach.add(key);
    queue.push(key);
  }
  for (let head = 0; head < queue.length; head += 1) {
    for (const source of reverse.get(queue[head] ?? "") ?? []) {
      if (canReach.has(source)) continue;
      canReach.add(source);
      queue.push(source);
    }
  }

  for (const key of graph.nodes.keys()) {
    if (!canReach.has(key)) throw new ModelViolation(name, traceTo(graph.nodes, key));
  }
};
