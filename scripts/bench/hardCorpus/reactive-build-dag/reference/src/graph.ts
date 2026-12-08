import { BuildError } from "./errors.ts";

export interface TaskContext {
  readonly id: string;
  readonly input: unknown;
  readonly deps: Readonly<Record<string, unknown>>;
  readonly signal: AbortSignal;
}

export interface TaskSpec {
  readonly id: string;
  readonly deps?: ReadonlyArray<string>;
  readonly input?: unknown;
  readonly run: (ctx: TaskContext) => unknown;
}

interface TaskNode {
  readonly id: string;
  readonly deps: ReadonlyArray<string>;
  input: unknown;
  readonly run: TaskSpec["run"];
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export class BuildGraph {
  readonly #tasks = new Map<string, TaskNode>();
  readonly #dependents = new Map<string, Set<string>>();

  addTask(spec: TaskSpec): void {
    if (this.#tasks.has(spec.id))
      throw new BuildError("DUPLICATE_TASK", `task ${spec.id} is already defined`);
    const deps = [...new Set(spec.deps ?? [])];
    this.#tasks.set(spec.id, { id: spec.id, deps, input: spec.input, run: spec.run });
    for (const dep of deps) {
      const set = this.#dependents.get(dep) ?? new Set<string>();
      set.add(spec.id);
      this.#dependents.set(dep, set);
    }
  }

  setInput(id: string, input: unknown): void {
    this.task(id).input = input;
  }

  has(id: string): boolean {
    return this.#tasks.has(id);
  }

  ids(): ReadonlyArray<string> {
    return [...this.#tasks.keys()].sort(byId);
  }

  task(id: string): TaskNode {
    const node = this.#tasks.get(id);
    if (!node) throw new BuildError("UNKNOWN_TASK", `task ${id} is not defined`);
    return node;
  }

  dependencies(id: string): ReadonlyArray<string> {
    return [...this.task(id).deps];
  }

  dependents(id: string): ReadonlyArray<string> {
    this.task(id);
    return [...(this.#dependents.get(id) ?? [])].sort(byId);
  }

  /** The targets and everything they transitively depend on. Missing dependencies throw. */
  closure(targets?: ReadonlyArray<string>): ReadonlyArray<string> {
    const roots = targets ?? this.ids();
    const seen = new Set<string>();
    const stack = roots.map((id) => this.task(id).id);
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const dep of this.task(id).deps) {
        if (!this.#tasks.has(dep))
          throw new BuildError("MISSING_DEPENDENCY", `${id} depends on missing task ${dep}`);
        if (!seen.has(dep)) stack.push(dep);
      }
    }
    return [...seen].sort(byId);
  }

  /** One dependency cycle reachable from the targets, as a closed path, or null. */
  findCycle(targets?: ReadonlyArray<string>): ReadonlyArray<string> | null {
    const { cycle } = this.#walk(this.closure(targets));
    return cycle;
  }

  /** Every task the targets need, each after all of its dependencies. Throws on a cycle. */
  topoOrder(targets?: ReadonlyArray<string>): ReadonlyArray<string> {
    const { cycle, order } = this.#walk(this.closure(targets));
    if (cycle) throw new BuildError("CYCLE", `dependency cycle: ${cycle.join(" -> ")}`, cycle);
    return order;
  }

  /** The given tasks plus every task that transitively depends on them, sorted by id. */
  affectedBy(ids: ReadonlyArray<string>): ReadonlyArray<string> {
    const seen = new Set<string>();
    const queue = ids.map((id) => this.task(id).id);
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]!;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const dependent of this.#dependents.get(id) ?? []) {
        if (!seen.has(dependent)) queue.push(dependent);
      }
    }
    return [...seen].sort(byId);
  }

  #walk(nodes: ReadonlyArray<string>): {
    readonly cycle: ReadonlyArray<string> | null;
    readonly order: ReadonlyArray<string>;
  } {
    const state = new Map<string, "open" | "done">();
    const order: string[] = [];
    for (const root of nodes) {
      if (state.has(root)) continue;
      const stack: Array<{ id: string; next: number }> = [{ id: root, next: 0 }];
      state.set(root, "open");
      while (stack.length > 0) {
        const frame = stack.at(-1)!;
        const deps = this.task(frame.id).deps;
        if (frame.next >= deps.length) {
          state.set(frame.id, "done");
          order.push(frame.id);
          stack.pop();
          continue;
        }
        const dep = deps[frame.next++]!;
        const seen = state.get(dep);
        if (seen === "open") {
          const path = stack.map((f) => f.id);
          return { cycle: closeCycle(path.slice(path.indexOf(dep))), order };
        }
        if (seen === undefined) {
          state.set(dep, "open");
          stack.push({ id: dep, next: 0 });
        }
      }
    }
    return { cycle: null, order };
  }
}

const closeCycle = (members: ReadonlyArray<string>): ReadonlyArray<string> => {
  let start = 0;
  for (let i = 1; i < members.length; i++) {
    if (members[i]! < members[start]!) start = i;
  }
  const rotated = [...members.slice(start), ...members.slice(0, start)];
  return [...rotated, rotated[0]!];
};
