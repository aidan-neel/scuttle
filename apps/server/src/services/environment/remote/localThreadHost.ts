import { beforeMove } from "../../agentMessageSteer.ts";
import type { Database } from "bun:sqlite";
import {
  type EnvironmentBinding,
  type EnvironmentHandoffId,
  type HandoffExportInput,
  type HandoffImportInput,
  type HandoffQueuedMessage,
  type HandoffReleaseInput,
  type HandoffReleaseResult,
  type LeadCrew,
  type LeadDuties,
  type Project,
  ReleasedLead,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { readOriginRemote } from "../../../cloud/cloudProjectGit.ts";
import { bindingVersion } from "../../../cloud/cloudFleetMaterialize.ts";
import { readAgentById, readAgentByPrimaryThreadId } from "../../agent/agentStore.ts";
import type { EventBus } from "../../EventBus.ts";
import { ProjectService } from "../../ProjectService.ts";
import { resolveProject } from "../../projectResolve.ts";
import type { ProviderService } from "../../ProviderService.ts";
import { hasStartingRun } from "../../schedule/runLifecycle.ts";
import type { SessionRollovers } from "../../sessionRollover.ts";
import { dropOpenQuestions } from "../../openQuestions.ts";
import { publishQueue } from "../../threadQueueDispatch.ts";
import { readThreadById } from "../../threadStore.ts";
import type { ThreadTurnBoundary } from "../../threadTurnBoundary.ts";
import { readLastTurnId } from "../environmentHandoffStore.ts";
import { isLocalDirectory } from "../localFolder.ts";
import { adoptCrew, type CrewAdoption, isMirrored, readCrew } from "./crewHandover.ts";
import {
  localizeDuties,
  mergeDuties,
  NO_DUTIES,
  publishDuties,
  type ResumedDuties,
} from "./leadDuties.ts";
import {
  forgetHandoff,
  type LeadHandoff,
  listHandoffsOf,
  resumeHandoffsOf,
} from "./leadHandoffStore.ts";
import { buildLeadRecord } from "./leadRecord.ts";
import {
  type Arrival,
  type Arrived,
  arriveLead,
  canArrive,
  departLead,
  type LeadPlace,
} from "./leadTransfer.ts";
import { selectionFor } from "./localizeSelection.ts";
import {
  dropImport,
  markImportStarted,
  readImport,
  saveImport,
  type StagedImport,
} from "./stagedImports.ts";
import {
  EnvironmentMoveError,
  isBusy,
  restoreHandoffQueue,
  type ThreadHost,
} from "./threadHost.ts";

const STOP_TIMEOUT_MS = 10_000;
const STOP_POLL_MS = 50;

const conflict = (detail: string) => new EnvironmentMoveError({ reason: "conflict", detail });
const invalid = (error: { readonly message: string }) =>
  new EnvironmentMoveError({ reason: "invalid", detail: error.message });
const missing = (id: ThreadId) =>
  new EnvironmentMoveError({ reason: "not-found", detail: `Thread "${id}" was not found.` });
const gone = (detail: string) => new EnvironmentMoveError({ reason: "gone", detail });

const releaseKey = (handoffId: EnvironmentHandoffId) => `release:${handoffId}`;
const ReleaseResult = Schema.fromJsonString(ReleasedLead);
const encodeRelease = Schema.encodeSync(ReleaseResult);
const decodeRelease = Schema.decodeUnknownSync(ReleaseResult);

export interface LocalThreadHostDeps {
  readonly db: Database;
  readonly eventBus: EventBus["Service"];
  readonly projects: ProjectService["Service"];
  readonly providers: ProviderService["Service"];
  readonly compact: SessionRollovers["compact"];
  readonly activeRuns: ReadonlyMap<string, unknown>;
  readonly boundary: ThreadTurnBoundary;
  readonly interrupt: (threadId: ThreadId) => Effect.Effect<unknown>;
  /** Wakes the lead for what its workers did meanwhile and follows the ones still running. */
  readonly welcomeCrew: (threadId: ThreadId, crew: CrewAdoption) => void;
}

/** What the source handed over when it let go, newer than what the import carried. */
export interface HandedOver {
  readonly queued: ReadonlyArray<HandoffQueuedMessage>;
  readonly workers?: LeadCrew["workers"];
  readonly duties: LeadDuties;
}

const arrivalOf = (staged: StagedImport, project: Project, handed: HandedOver): Arrival => {
  const { input, modelSelection, cwd, runtime, worktreePath } = staged;
  const { handoffId, record, source, fromCwd, summary, crew } = input;

  return {
    handoffId,
    record,
    place: { project, cwd, runtime, worktreePath },
    modelSelection,
    from: source,
    fromCwd,
    summary,
    queued: handed.queued,
    duties: handed.duties,
    crew: { ...crew, workers: handed.workers ?? crew.workers },
  };
};

export const makeLocalThreadHost = (deps: LocalThreadHostDeps) => {
  const { db, eventBus, boundary } = deps;

  const isRunning = (threadId: ThreadId) => {
    const thread = readThreadById(db, threadId);
    return (
      thread !== null &&
      (deps.activeRuns.has(threadId) || isBusy(thread) || hasStartingRun(db, threadId))
    );
  };

  const publishLead = (threadId: ThreadId) => {
    if (readThreadById(db, threadId)?.environment) dropOpenQuestions(db, eventBus, threadId);
    const thread = readThreadById(db, threadId);
    if (thread) eventBus.publishSync({ kind: "thread.upserted", thread });
    const agent = readAgentByPrimaryThreadId(db, threadId);
    if (agent) eventBus.publishSync({ kind: "agent.upserted", agent });
    publishQueue(db, eventBus, threadId);
    publishDuties(db, eventBus, threadId);
  };

  const exportThread = Effect.fn("LocalThreadHost.exportThread")(function* (
    threadId: ThreadId,
    input: HandoffExportInput,
  ) {
    const thread = readThreadById(db, threadId);
    if (!thread) return yield* missing(threadId);
    if (thread.environment)
      return yield* conflict(`This agent already moved to ${thread.environment.name}.`);
    if (isRunning(threadId) || beforeMove(db, threadId))
      return yield* conflict("It's working on a turn. Move it once the turn ends.");
    const agent = readAgentByPrimaryThreadId(db, threadId);
    if (agent?.kind === "orchestrator")
      return yield* conflict(`${agent.name} works across every machine, so it stays on this one.`);

    const project = yield* deps.projects.get(thread.projectId).pipe(Effect.mapError(invalid));
    const origin = project.isScratch ? null : yield* readOriginRemote(project.path);
    const compacted = yield* Effect.tryPromise({
      try: () =>
        deps.compact(thread, {
          focus: `Moving this conversation to ${input.to.name}. Keep what the next session there needs to continue the work.`,
        }),
      catch: (error) => new EnvironmentMoveError({ reason: "unavailable", detail: String(error) }),
    });
    const cloudProjectId = origin?.projectId ?? null;
    const record = buildLeadRecord(db, compacted.thread, cloudProjectId);
    if (!record)
      return yield* invalid(new Error("Its history has a field the other machine can't store."));

    return {
      record,
      sessionEpoch: compacted.sessionEpoch,
      lastTurnId: readLastTurnId(db, threadId),
      summary: compacted.summary,
      workers: readCrew(db, threadId),
      cloudProjectId,
    };
  });

  const savedRelease = (handoffId: EnvironmentHandoffId) => {
    const row = db
      .query<{ result_json: string }, [string]>(
        "SELECT result_json FROM inbound_requests WHERE request_id = ? AND result_json IS NOT NULL",
      )
      .get(releaseKey(handoffId));
    return row ? decodeRelease(row.result_json) : null;
  };

  const stopTurn = Effect.fn("LocalThreadHost.stopTurn")(function* (threadId: ThreadId) {
    const deadline = Date.now() + STOP_TIMEOUT_MS;
    while (isRunning(threadId)) {
      if (
        beforeMove(db, threadId) ||
        db
          .query(
            "SELECT 1 FROM turns WHERE thread_id=? AND status='running' AND routing_json IS NOT NULL",
          )
          .get(threadId)
      )
        return yield* conflict("It's working on a turn. Move it once the turn ends.");
      yield* deps.interrupt(threadId);
      if (Date.now() > deadline)
        return yield* new EnvironmentMoveError({
          reason: "unavailable",
          detail: "The running turn there hasn't stopped yet.",
        });
      yield* Effect.sleep(STOP_POLL_MS);
    }
  });

  const releaseThread = Effect.fn("LocalThreadHost.releaseThread")(function* (
    threadId: ThreadId,
    input: HandoffReleaseInput,
  ): Effect.fn.Return<HandoffReleaseResult, EnvironmentMoveError> {
    const saved = savedRelease(input.handoffId);
    if (saved) return saved;
    const held = readThreadById(db, threadId);
    if (!held) return yield* gone("That machine no longer has this thread.");
    const { environment, remoteThreadId } = held;
    const isPassedOn = environment !== undefined && environment.id !== input.to.id;
    if (input.sessionEpoch === null && isPassedOn && remoteThreadId) {
      return {
        kind: "passed-on",
        environment,
        threadId: remoteThreadId,
        bindingVersion: bindingVersion(db, "threads", threadId),
      };
    }
    const wentBackEarlier =
      environment?.id === input.to.id &&
      bindingVersion(db, "threads", threadId) < input.bindingVersion;
    if (input.sessionEpoch === null && wentBackEarlier)
      return yield* gone("That machine never started this conversation again.");
    if (input.sessionEpoch === null) yield* stopTurn(threadId);

    const released = db.transaction(() => {
      const thread = readThreadById(db, threadId);
      if (!thread || isRunning(threadId) || beforeMove(db, threadId)) return null;
      const version = bindingVersion(db, "threads", threadId);
      // Connect may have pointed this copy at its new machine before that machine asked for it.
      const alreadyPointed =
        thread.environment?.id === input.to.id && version === input.bindingVersion;
      if (!alreadyPointed && (thread.environment || version >= input.bindingVersion)) return null;
      const changedSinceExport =
        input.sessionEpoch !== null &&
        ((thread.sessionEpoch ?? 0) !== input.sessionEpoch ||
          readLastTurnId(db, threadId) !== input.lastTurnId);
      if (changedSinceExport) return null;

      const departed = departLead(db, { ...input, thread, link: null });
      const result: ReleasedLead = {
        kind: "released",
        queued: departed.queued,
        workers: departed.workers,
        duties: departed.duties,
      };
      db.query(`INSERT INTO inbound_requests
        (origin_environment_id, request_id, kind, state, result_json, created_at)
        VALUES (?, ?, 'handoff', 'done', ?, ?)`).run(
        input.origin,
        releaseKey(input.handoffId),
        encodeRelease(result),
        departed.handoff.createdAt,
      );

      return { result, handoff: departed.handoff };
    })();
    if (!released)
      return yield* conflict(
        "The conversation changed on that machine during the move. Try again.",
      );

    publishLead(threadId);
    eventBus.publishSync({ kind: "thread.environmentHandoff", handoff: released.handoff });

    return released.result;
  });

  /** A worktree the lead left here is still its place when it returns to the same project. */
  const placeFor = (threadId: ThreadId, project: Pick<Project, "id" | "path">) => {
    const previous = readThreadById(db, threadId);
    const worktree =
      previous?.projectId === project.id && previous.worktreePath ? previous.worktreePath : null;

    return worktree && isLocalDirectory(worktree)
      ? { cwd: worktree, runtime: "worktree" as const, worktreePath: worktree }
      : { cwd: project.path, runtime: "local" as const, worktreePath: null };
  };

  const stage = Effect.fn("LocalThreadHost.stage")(function* (
    input: HandoffImportInput,
    project: Project,
    place: Omit<LeadPlace, "project">,
  ) {
    const { selection, warnings } = selectionFor(
      input.record.thread.modelSelection,
      yield* deps.providers.listSnapshots(),
    );

    const staged: StagedImport = {
      input,
      modelSelection: selection,
      projectId: project.id,
      ...place,
    };
    // Past this point the source lets go, so a lead that can't start here has to fail now.
    const fits = yield* Effect.try({
      try: () => canArrive(db, arrivalOf(staged, project, { queued: [], duties: NO_DUTIES })),
      catch: () => invalid(new Error("This conversation conflicts with what that machine has.")),
    });
    if (!fits) return yield* conflict("A newer copy of this conversation is already there.");

    return { warnings, staged };
  });

  const importThread = Effect.fn("LocalThreadHost.importThread")(function* (
    input: HandoffImportInput,
  ) {
    const saved = readImport(db, input.handoffId);
    if (saved.kind === "staged") return saved.result;
    if (saved.kind === "started") return yield* conflict("This move already finished.");

    const threadId = ThreadId.make(input.record.thread.id);
    const existing = readThreadById(db, threadId);
    if (existing && !existing.environment)
      return yield* conflict("That machine already runs this conversation.");
    const agent = input.record.agent && readAgentById(db, input.record.agent.id);
    if (agent && agent.primaryThreadId !== threadId)
      return yield* conflict(`${agent.name} already works in another conversation there.`);

    const resolved = yield* resolveProject(input.project).pipe(
      Effect.provideService(ProjectService, deps.projects),
    );
    if (resolved.kind === "unresolved")
      return yield* new EnvironmentMoveError({ reason: "invalid", detail: resolved.message });

    const { project, matchedBy } = resolved;
    const { staged, warnings } = yield* stage(
      input,
      yield* deps.projects.get(project.id).pipe(Effect.mapError(invalid)),
      placeFor(threadId, project),
    );
    const result = { threadId, cwd: staged.cwd, project, matchedBy, warnings };
    saveImport(db, staged, result);

    return result;
  });

  const announce = (arrived: Arrived) => {
    const { thread, handoff, crew } = arrived;
    publishLead(thread.id);
    eventBus.publishSync({ kind: "thread.environmentHandoff", handoff });
    deps.welcomeCrew(thread.id, crew);
    boundary.requestDrain(thread.id);
  };

  /** Connect can start the lead here before its source does. It still needs what only that has. */
  const joinStarted = Effect.fn("LocalThreadHost.joinStarted")(function* (
    { input }: StagedImport,
    { queued, workers = input.crew.workers, duties }: HandedOver,
  ) {
    const { handoffId, source, record } = input;
    const threadId = ThreadId.make(record.thread.id);
    // A lead that follows its source fetches the workers from there.
    const isFollowing = listHandoffsOf(db, threadId).some(
      ({ step }) => step.phase === "superseding",
    );
    const unknown = workers.filter(({ delegation }) => !isMirrored(db, source, delegation.id));
    const joined = takeOver(
      threadId,
      handoffId,
      { queued, workers: isFollowing ? [] : unknown, duties },
      source,
      { schedules: [], prWatches: [] },
    );
    if (!joined) return yield* conflict("A newer copy of this conversation is already there.");
    markImportStarted(db, handoffId);
  });

  /** Starts a lead saved here. A repeat after it started does nothing. */
  const start = Effect.fn("LocalThreadHost.start")(function* (
    handoffId: EnvironmentHandoffId,
    received: HandedOver,
  ) {
    const saved = readImport(db, handoffId);
    if (saved.kind === "started") return;
    if (saved.kind === "none") return yield* gone("That machine no longer has the saved move.");

    const { staged } = saved;
    const duties = localizeDuties(received.duties, yield* deps.providers.listSnapshots());
    const handed = { ...received, duties };
    const project = yield* deps.projects.get(staged.projectId).pipe(
      Effect.catch(() => deps.projects.ensureScratch({})),
      Effect.mapError(invalid),
    );
    const arrived = db.transaction(() => {
      const lead = arriveLead(db, arrivalOf(staged, project, handed));
      if (!lead) return null;
      markImportStarted(db, handoffId);
      resumeHandoffsOf(db, lead.thread.id);

      return lead;
    })();
    if (!arrived) return yield* joinStarted(staged, handed);

    announce(arrived);
  });

  /** Adds what the source still had to a lead that already works here. */
  const takeOver = (
    threadId: ThreadId,
    handoffId: EnvironmentHandoffId,
    { queued, workers, duties }: Omit<ReleasedLead, "kind">,
    environment: EnvironmentBinding,
    resumed: ResumedDuties,
  ): boolean => {
    const crew = db.transaction(() => {
      const parent = readThreadById(db, threadId);
      if (!parent || parent.environment) return null;
      restoreHandoffQueue(db, threadId, queued);
      mergeDuties(db, parent, duties, resumed);
      forgetHandoff(db, handoffId);

      return adoptCrew(db, parent, { environment, workers }, handoffId);
    })();
    if (!crew) return false;

    publishQueue(db, eventBus, threadId);
    publishDuties(db, eventBus, threadId);
    deps.welcomeCrew(threadId, crew);
    if (!isRunning(threadId)) boundary.requestDrain(threadId);

    return true;
  };

  /** Takes over from a source that let go after the lead was taken back without it. */
  const takeLate = Effect.fn("LocalThreadHost.takeLate")(function* (
    { threadId, handoffId, environmentId, environmentName }: LeadHandoff,
    released: ReleasedLead,
    resumed: ResumedDuties,
  ) {
    const duties = localizeDuties(released.duties, yield* deps.providers.listSnapshots());
    const environment = { id: environmentId, name: environmentName };

    return takeOver(threadId, handoffId, { ...released, duties }, environment, resumed);
  });

  const abortImport = Effect.fn("LocalThreadHost.abortImport")(function* (
    handoffId: EnvironmentHandoffId,
  ) {
    if (readImport(db, handoffId).kind === "started")
      return yield* conflict("This move already finished.");
    dropImport(db, handoffId);
  });

  const host: ThreadHost = {
    exportThread: (id, input) => boundary.runEffect(id, exportThread(id, input)),
    releaseThread: (id, input) => boundary.runEffect(id, releaseThread(id, input)),
    importThread,
    completeImport: (id, { handoffId, queued, duties }) =>
      boundary.runEffect(id, start(handoffId, { queued, duties })),
    abortImport: (id, { handoffId }) => boundary.runEffect(id, abortImport(handoffId)),
  };

  /** The unserialized steps are for a caller that holds the thread's turn boundary. */
  return { ...host, stage, start, dropStaged: abortImport, takeLate, publishLead };
};

export type LocalThreadHost = ReturnType<typeof makeLocalThreadHost>;
