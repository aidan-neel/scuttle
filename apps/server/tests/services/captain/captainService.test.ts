import { expect, it } from "bun:test";
import type { ServerPushEvent } from "@scuttle/contracts";
import { activityModel, activeWork } from "../../../src/services/captain/captainActivity.ts";
import { ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Config from "../../../src/config.ts";
import * as Sqlite from "../../../src/persistence/Sqlite.ts";
import * as Events from "../../../src/services/EventBus.ts";
import { seedThread } from "../design/designTestLayer.ts";
import * as Awake from "../../../src/services/keepAwake.ts";
import * as Captain from "../../../src/services/captain/CaptainService.ts";
const base = Layer.mergeAll(
  Sqlite.layer.pipe(Layer.provide(Config.layer({ dbPath: ":memory:" }))),
  Events.layer,
  Awake.makeLayer(() => null),
);
const layer = Captain.layer.pipe(Layer.provideMerge(base));
const root = ThreadId.make("root"),
  crew = ThreadId.make("crew");
const setup = Effect.gen(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;
  const events: ServerPushEvent[] = [];
  (yield* Events.EventBus).subscribe((e) => events.push(e));
  for (const id of [root, crew]) seedThread(db, id, "project");
  db.run(`INSERT INTO turns(id,thread_id,seq,user_message,assistant_message,status,started_at,model_selection_json)
 VALUES ('turn','root',1,'original','reply','completed','2026-01-01','{}')`);
  return { db, events, svc: yield* Captain.CaptainService };
});
it("promotes, updates and demotes without deleting crew or history", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { svc, events, db } = yield* setup;
      expect(
        yield* Effect.flip(svc.promoteThread(root, { name: "A", description: "x".repeat(141) })),
      ).toMatchObject({ _tag: "CaptainError" });
      const c = yield* svc.promoteThread(root, {
        name: "A",
        description: "x".repeat(140),
        alias: "a",
      });
      expect(c.drivePath).toBe("captains/root");
      yield* svc.promoteThread(root, { name: "B" });
      expect(
        yield* svc.updateCaptain(root, { pinned: true, visibility: "shared", description: null }),
      ).toMatchObject({
        name: "B",
        alias: "a",
        description: null,
        pinned: true,
        visibility: "shared",
      });
      yield* Effect.flip(svc.assignCrewThread(root, root));
      yield* svc.assignCrewThread(root, crew);
      db.run(
        `UPDATE threads SET status_json='{"kind":"running","phase":"working","startedAt":"now"}' WHERE id='crew'`,
      );
      expect(yield* svc.listCrewThreads(root)).toMatchObject([{ id: crew, captainThreadId: root }]);
      yield* svc.recordQuietRun(root, { source: "timer", summary: "a" });
      yield* svc.recordQuietRun(root, { source: "timer", summary: "b", eventCount: 3 });
      expect(yield* svc.listQuietRuns(root, 1)).toMatchObject([{ summary: "b", eventCount: 3 }]);
      expect(yield* svc.listCaptains()).toMatchObject([
        {
          threadId: root,
          captainSummary: { crewCount: 1, workingCrewCount: 1, digestPreview: "b" },
        },
      ]);
      yield* svc.demoteThread(root);
      expect(yield* svc.getCaptain(root)).toBeNull();
      expect(db.query("SELECT captain_thread_id FROM threads WHERE id='crew'").get()).toEqual({
        captain_thread_id: null,
      });
      expect(db.query("SELECT user_message FROM turns").get()).toEqual({
        user_message: "original",
      });
      expect(events.at(-1)).toEqual({ kind: "thread.captain.changed", threadId: root });
    }).pipe(Effect.provide(layer)),
  ));
it("stores a one-line status, announces each change once, and keeps it through edits", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { svc, events } = yield* setup;
      const announced = () => events.filter((e) => e.kind === "thread.captain.changed").length;
      const stored = Effect.map(svc.getCaptain(root), (found) => found?.captain.status);
      yield* Effect.flip(svc.setStatus(root, "Not a captain yet"));
      yield* svc.promoteThread(root, { name: "A" });
      expect(yield* stored).toBeNull();

      const before = announced();
      expect(yield* svc.setStatus(root, "  Fixing\n the\ttabs ")).toBe("Fixing the tabs");
      yield* svc.setStatus(root, "Fixing the tabs");
      expect(announced()).toBe(before + 1);

      yield* svc.updateCaptain(root, { name: "B" });
      expect((yield* svc.listCaptains())[0]?.captain).toMatchObject({
        name: "B",
        status: "Fixing the tabs",
      });

      yield* svc.setStatus(root, "x".repeat(80));
      expect(yield* Effect.flip(svc.setStatus(root, "x".repeat(81)))).toMatchObject({
        _tag: "CaptainError",
      });
      expect(yield* stored).toBe("x".repeat(80));

      expect(yield* svc.setStatus(root, " \n ")).toBeNull();
      expect(yield* stored).toBeNull();
    }).pipe(Effect.provide(layer)),
  ));
it("detaches promoted crew and persists sleep inhibition", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { svc, db } = yield* setup;
      yield* svc.promoteThread(root, { name: "A" });
      yield* svc.assignCrewThread(root, crew);
      yield* svc.promoteThread(crew, { name: "B" });
      expect(yield* svc.listCrewThreads(root)).toEqual([]);
      yield* Effect.flip(svc.assignCrewThread(root, crew));
      const awake = yield* Awake.KeepAwakeService;
      for (const enabled of [true, false]) {
        yield* svc.setKeepAwake(root, enabled);
        expect(yield* awake.isActive(root)).toBe(enabled);
        expect(db.query("SELECT keep_awake FROM threads WHERE id='root'").get()).toEqual({
          keep_awake: Number(enabled),
        });
      }
    }).pipe(Effect.provide(layer)),
  ));

it("summarizes only ongoing Captain work with a permitted fast model", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { db, svc } = yield* setup;
      const captain = yield* svc.promoteThread(root, { name: "Rook" });
      yield* svc.assignCrewThread(root, crew);
      expect(activeWork(db)).toEqual([]);
      db.run(
        `UPDATE threads SET status_json='{"kind":"running","phase":"working","startedAt":"now"}' WHERE id='crew'`,
      );
      db.run(`INSERT INTO turns(id,thread_id,seq,user_message,assistant_message,status,started_at,model_selection_json)
    VALUES ('active','crew',1,'private request','private reply','running','2026-01-01','{}')`);
      db.run(`INSERT INTO activities(id,turn_id,thread_id,seq,kind,label,active_label,detail,status,started_at)
    VALUES('a','active','crew',1,'tool','Read','Reading files','private details','running','2026-01-01'),
    ('b','active','crew',2,'thinking','private','private',null,'running','2026-01-02')`);
      expect(activeWork(db)).toEqual([
        { owner: root, id: "active", title: "Design", step: "Reading files" },
      ]);
      const provider = {
        id: ProviderId.make("claude"),
        kind: "claude",
        name: "Claude",
        enabled: true,
        status: "ready",
        models: [{ name: "Opus", slug: "opus", efforts: [] }],
        binaryPath: "",
        launchArgs: "",
        checkedAt: "2026-01-01",
      } as const;
      expect(activityModel(provider, captain)).toBeUndefined();
      const fast = {
        ...provider,
        models: [...provider.models, { name: "Haiku", slug: "haiku", efforts: [] }],
      };
      expect(activityModel(fast, captain)?.model).toBe("haiku");
      expect(
        activityModel(fast, {
          ...captain,
          limits: {
            ...captain.limits,
            allowedModels: [{ providerKind: "claude", providerId: provider.id, model: "opus" }],
          },
        }),
      ).toBeUndefined();
    }).pipe(Effect.provide(layer)),
  ));
