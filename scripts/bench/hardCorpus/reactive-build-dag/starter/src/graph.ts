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

export class BuildGraph {
  readonly #tasks = new Map<string, TaskNode>();

  addTask(spec: TaskSpec): void {
    if (this.#tasks.has(spec.id))
      throw new BuildError("DUPLICATE_TASK", `task ${spec.id} is already defined`);
    this.#tasks.set(spec.id, {
      id: spec.id,
      deps: [...(spec.deps ?? [])],
      input: spec.input,
      run: spec.run,
    });
  }

  setInput(id: string, input: unknown): void {
    this.task(id).input = input;
  }

  has(id: string): boolean {
    return this.#tasks.has(id);
  }

  ids(): ReadonlyArray<string> {
    return [...this.#tasks.keys()];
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
    return [...this.#tasks.values()].filter((node) => node.deps.includes(id)).map((n) => n.id);
  }

  /** One dependency cycle, or null. */
  findCycle(_targets?: ReadonlyArray<string>): ReadonlyArray<string> | null {
    const visit = (id: string, path: ReadonlyArray<string>): ReadonlyArray<string> | null => {
      if (path.includes(id)) return path.slice(path.indexOf(id));
      for (const dep of this.task(id).deps) {
        if (!this.#tasks.has(dep))
          throw new BuildError("MISSING_DEPENDENCY", `missing dependency ${dep}`);
        const found = visit(dep, [...path, id]);
        if (found) return found;
      }
      return null;
    };
    for (const id of this.#tasks.keys()) {
      const found = visit(id, []);
      if (found) return found;
    }
    return null;
  }

  /** Every task the targets need, each after all of its dependencies. Throws on a cycle. */
  topoOrder(targets?: ReadonlyArray<string>): ReadonlyArray<string> {
    const cycle = this.findCycle(targets);
    if (cycle) throw new BuildError("CYCLE", `dependency cycle: ${cycle.join(" -> ")}`, cycle);
    const order: string[] = [];
    const done = new Set<string>();
    const visit = (id: string) => {
      if (done.has(id)) return;
      done.add(id);
      for (const dep of this.task(id).deps) visit(dep);
      order.push(id);
    };
    for (const id of targets ?? [...this.#tasks.keys()]) visit(id);
    return order;
  }

  /** The given tasks plus every task that transitively depends on them, sorted by id. */
  affectedBy(ids: ReadonlyArray<string>): ReadonlyArray<string> {
    const found = new Set<string>();
    const visit = (id: string) => {
      found.add(id);
      for (const dependent of this.dependents(id)) visit(dependent);
    };
    for (const id of ids) visit(id);
    return [...found].sort();
  }
}
