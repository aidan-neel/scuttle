import { expect, it } from "bun:test";
import type { ServerPushEvent } from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Config from "../../../src/config.ts";
import * as Sqlite from "../../../src/persistence/Sqlite.ts";
import * as Events from "../../../src/services/EventBus.ts";
import { seedThread } from "../design/designTestLayer.ts";
import * as Awake from "../../../src/services/keepAwake.ts";
import * as Captain from "../../../src/services/captain/CaptainService.ts";
import * as ThreadAsk from "../../../src/services/captain/ThreadAskService.ts";
const base = Layer.mergeAll(
  Sqlite.layer.pipe(Layer.provide(Config.layer({ dbPath: ":memory:" }))),
  Events.layer,
  Awake.makeLayer(() => null),
);
const layer = Layer.merge(Captain.layer, ThreadAsk.layer).pipe(Layer.provideMerge(base));
const root = ThreadId.make("root"),
  crew = ThreadId.make("crew");
const setup = Effect.gen(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;
  const events: ServerPushEvent[] = [];
  (yield* Events.EventBus).subscribe((e) => events.push(e));
  for (const id of [root, crew]) seedThread(db, id, "project");
  db.run(`INSERT INTO turns(id,thread_id,seq,user_message,assistant_message,status,started_at,model_selection_json)
 VALUES ('turn','root',1,'original','reply','completed','2026-01-01','{}')`);
  return {
    db,
    events,
    svc: yield* ThreadAsk.ThreadAskService,
    captains: yield* Captain.CaptainService,
  };
});
const ask = {
  kind: "decision",
  title: "Choose",
  summaryBullets: [],
  options: [{ id: "yes", label: "Yes" }],
  allowFreeText: false,
} as const;
it("combines crew and captain asks in order and resolves each only once", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { svc, captains, db, events } = yield* setup;
      yield* captains.promoteThread(root, { name: "A" });
      yield* captains.assignCrewThread(root, crew);
      const first = yield* svc.createAsk({ ...ask, threadId: crew });
      expect(events.slice(-2)).toEqual([
        { kind: "thread.asks.changed", threadId: crew },
        { kind: "thread.captain.changed", threadId: root },
      ]);
      const second = yield* svc.createAsk(root, {
        ...ask,
        sourceTurnId: TurnId.make("turn"),
        allowFreeText: true,
      });
      seedThread(db, "other", "project");
      yield* svc.createAsk(ThreadId.make("other"), ask);
      expect(yield* svc.listCaptainPendingAsks(root)).toEqual([first, second]);
      expect(yield* svc.listGlobalPendingAsks()).toHaveLength(3);
      yield* Effect.flip(svc.createAsk(crew, { ...ask, sourceTurnId: TurnId.make("turn") }));
      yield* Effect.flip(svc.resolveAsk(first.id, { action: "answer", freeTextAnswer: "no" }));
      yield* Effect.flip(
        svc.resolveAsk(first.id, { action: "answer", selectedOptionId: "unknown" }),
      );
      const answered = yield* svc.resolveAsk(first.id, {
        action: "answer",
        selectedOptionId: "yes",
      });
      expect(answered.resolvedAt).toBeTruthy();
      expect(yield* svc.listAsks(crew, "answered")).toEqual([answered]);
      yield* Effect.flip(svc.resolveAsk(first.id, { action: "dismiss" }));
      yield* svc.resolveAsk(second.id, { action: "dismiss" });
      expect(yield* svc.listCaptainPendingAsks(root)).toEqual([]);
    }).pipe(Effect.provide(layer)),
  ));
it("counts all four pending sources including project-only review findings", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { svc, captains, db } = yield* setup;
      yield* captains.promoteThread(root, { name: "A" });
      yield* captains.assignCrewThread(root, crew);
      yield* svc.createAsk(crew, ask);
      db.run(`INSERT INTO approvals(id,thread_id,turn_id,kind,title,options_json,status,created_at) VALUES('ap','root','turn','permission','approve','[]','pending','now');
 INSERT INTO pr_watches(id,thread_id,project_id,repo,pr_number,url,created_at,updated_at) VALUES('pr','crew','project','repo',1,'url','now','now');
 INSERT INTO reviews(id,project_id,status,created_at,summary_json) VALUES('r','project','passed','now','{}');
 INSERT INTO review_findings VALUES('f','r','{"state":"open"}'),('g','r','{"state":"fixed"}');`);
      expect(yield* svc.getNeedsYouCounts()).toEqual({
        total: 4,
        asks: 1,
        approvals: 1,
        openPrs: 1,
        reviewFindings: 1,
        byCaptainThreadId: { root: 3 },
      });
      expect((yield* captains.getCaptain(root))?.captainSummary).toMatchObject({
        ownNeedsYouCount: 1,
        crewNeedsYouCount: 2,
        openPrCount: 1,
      });
    }).pipe(Effect.provide(layer)),
  ));
