# Make the incremental build graph correct and fast

This repository is the core of an incremental build tool: a task graph (`BuildGraph`), a content-addressed cache (`MemoryCache`, `cacheKey`, `fingerprint`), and a parallel scheduler (`build`). The CLI builds monorepos with thousands of tasks.

Users report that shared dependencies build several times, `--jobs` is not respected, one failing package aborts unrelated packages, Ctrl-C leaves compilers running, rebuilds after a whitespace-only change rebuild everything, and large repos hang on startup. Bring the implementation up to the contract below. Keep the exported API in `src/index.ts`, use only Bun built-ins, keep every source file under 500 lines, and add tests for what you fix.

## Graph

- `addTask({ id, deps?, input?, run })`. Tasks may be added before their dependencies. A duplicate id throws `DUPLICATE_TASK`. Any method given an unknown id throws `UNKNOWN_TASK`.
- `setInput(id, input)` replaces a task's input.
- `dependencies(id)` returns the declared dependencies. `dependents(id)` returns the direct dependents, sorted by id.
- `affectedBy(ids)` returns the given tasks plus every task that transitively depends on them, sorted by id.
- `closure(targets?)`, `findCycle(targets?)` and `topoOrder(targets?)` consider only the targets and what they transitively depend on. With no targets they consider every task. A dependency that does not exist throws `MISSING_DEPENDENCY`, and the message names both the task and the missing dependency.
- `findCycle` returns `null` or a cycle as a closed path that follows dependency edges (`a` depends on `b` is the edge `a -> b`). The path starts and ends at the cycle member with the smallest id, for example `["k", "x", "m", "k"]`. A self-dependency is `["a", "a"]`. If there are several cycles, return any one of them.
- `topoOrder` lists every task in scope once, each after all of its dependencies. It throws a `BuildError` with code `CYCLE` whose `cycle` property is the `findCycle` path.
- Graph operations must stay linear in tasks plus edges and must not overflow the stack. Graphs can have tens of thousands of tasks, deep chains and heavy fan-in.

## Cache keys

- `fingerprint(value)` is a SHA-256 of the value's JSON with object keys sorted at every depth. Array order matters.
- `cacheKey(id, input, depOutputs)` hashes the id, the input fingerprint, and the fingerprint of each direct dependency's **output**, sorted by dependency id. Declaration order does not matter. Keying on outputs gives early cutoff: if a task reruns and produces the same output, its dependents stay cached.

## build(graph, { targets?, concurrency = 4, signal?, cache? })

- Validates the scope first (missing dependencies, cycles). Nothing runs if validation fails, and the promise rejects with that `BuildError`.
- Each task runs at most once per build, and only after all of its dependencies succeeded. `run` receives `{ id, input, deps, signal }`, where `deps` maps each direct dependency id to its output.
- No more than `concurrency` `run` calls are in flight at once, and the scheduler keeps that many busy when enough work is ready.
- On a cache hit, the task does not run. Its cached output is used and it is listed in `cached`. Executed tasks are listed in `executed` and stored in the cache.
- A task that throws, synchronously or asynchronously, is listed in `failed` as `{ id, error: message }`. Its transitive dependents are listed in `skipped` (sorted) and never run. Independent tasks keep running, and the build still resolves with the report.
- Cancellation: once `signal` aborts, no new task starts, and running tasks see the abort through their `signal`. The build rejects with code `ABORTED` only after every task that started has settled. An already-aborted signal runs nothing.
