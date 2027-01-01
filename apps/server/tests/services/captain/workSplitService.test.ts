import { expect, it } from "bun:test";
import type { ServerPushEvent } from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Config from "../../../src/config.ts";
import * as Sqlite from "../../../src/persistence/Sqlite.ts";
import * as Events from "../../../src/services/EventBus.ts";
import { seedThread } from "../design/designTestLayer.ts";
import * as WorkSplit from "../../../src/services/captain/WorkSplitService.ts";
const base = Layer.mergeAll(
  Sqlite.layer.pipe(Layer.provide(Config.layer({ dbPath: ":memory:" }))),
  Events.layer,
);
const layer = WorkSplit.layer.pipe(Layer.provideMerge(base));
const root = ThreadId.make("root"),
  crew = ThreadId.make("crew");
const setup = Effect.gen(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;
  const events: ServerPushEvent[] = [];
  (yield* Events.EventBus).subscribe((e) => events.push(e));
  for (const id of [root, crew]) seedThread(db, id, "project");
  db.run(`INSERT INTO turns(id,thread_id,seq,user_message,assistant_message,status,started_at,model_selection_json)
 VALUES ('turn','root',1,'original','reply','completed','2026-01-01','{}')`);
  return { db, events, svc: yield* WorkSplit.WorkSplitService };
});
it("shares side chat placement and isolates full and summary forks", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { svc, db } = yield* setup;
      db.run(
        "UPDATE threads SET runtime='worktree',worktree_path='/tree',cwd='/tree/src',effort='high' WHERE id='root'",
      );
      const side = yield* svc.createSideChat(root, { title: "Side" });
      expect(side).toMatchObject({
        title: "Side",
        parentThreadId: root,
        splitKind: "side_chat",
        runtime: "worktree",
        worktreePath: "/tree",
        cwd: "/tree/src",
        branch: "main",
        modelSelection: { model: "sonnet", effort: "high" },
      });
      expect(side.activeSummary).toContain("reply");
      yield* Effect.flip(
        svc.spawnSubagentRecord(side.id, { mode: "read", title: "Cycle", prompt: "Check" }, root),
      );
      db.run("UPDATE threads SET active_summary='summary' WHERE id='root'");
      const target = { branch: "fork", worktreePath: "/fork", cwd: "/fork/src" };
      const full = yield* svc.createForkRecord(root, { kind: "fork" }, target);
      expect(full).toMatchObject({ ...target, splitKind: "fork", parentThreadId: root });
      const short = yield* svc.createForkRecord(root, { kind: "fork_summary" }, target);
      expect(short.activeSummary).toBe("summary");
      const turns = db.query(
        "SELECT id,user_message,assistant_message FROM turns WHERE thread_id=?",
      );
      expect(turns.all(short.id)).toEqual([]);
      expect(turns.all(full.id)).toMatchObject([
        { user_message: "original", assistant_message: "reply" },
      ]);
      expect(turns.get(full.id)).not.toEqual(turns.get(root));
    }).pipe(Effect.provide(layer)),
  ));
it("allocates sibling paths and enforces depth and terminal status", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { svc, db, events } = yield* setup;
      const a = { mode: "read", title: "Inspect", prompt: "Check" } as const;
      const [b, c, d, e, f] = [
        ThreadId.make("b"),
        ThreadId.make("c"),
        ThreadId.make("d"),
        ThreadId.make("e"),
        ThreadId.make("f"),
      ] as const;
      for (const id of [b, c, d, e, f]) seedThread(db, id, "project");
      const first = yield* svc.spawnSubagentRecord(root, a, crew);
      yield* svc.spawnSubagentRecord(crew, a, b);
      yield* svc.spawnSubagentRecord(crew, a, c);
      yield* svc.spawnSubagentRecord(root, a, d);
      yield* svc.spawnSubagentRecord(b, a, e);
      yield* Effect.flip(svc.spawnSubagentRecord(e, a, f));
      yield* Effect.flip(svc.spawnSubagentRecord(e, { ...a, maxDepth: 9 }, f));
      expect((yield* svc.listSubagentRuns(root)).map((run) => run.dottedPath)).toEqual([
        "1",
        "1.1",
        "1.2",
        "2",
        "1.1.1",
      ]);
      expect(yield* svc.completeSubagentRun(first.id, "completed", "done")).toMatchObject({
        status: "completed",
        summary: "done",
      });
      yield* Effect.flip(svc.completeSubagentRun(first.id, "failed"));
      expect(events.at(-1)).toEqual({ kind: "subagents.changed", threadId: root });
    }).pipe(Effect.provide(layer)),
  ));
it("keeps the original version and rejects edits from other threads", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { svc, db } = yield* setup;
      const turn = TurnId.make("turn");
      yield* Effect.flip(svc.recordMessageVersion(crew, turn, "bad"));
      yield* svc.recordMessageVersion(root, turn, "edited");
      yield* svc.recordMessageVersion(root, turn, "final");
      expect(yield* svc.listMessageVersions(turn)).toMatchObject([
        { version: 1, content: "original" },
        { version: 2, content: "edited" },
        { version: 3, content: "final" },
      ]);
      expect(db.query("SELECT user_message FROM turns").get()).toEqual({ user_message: "final" });
    }).pipe(Effect.provide(layer)),
  ));
