import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type {
  AddExternalSkillInput,
  CheckExternalSkillInput,
  ExternalSkill,
  UpdateExternalSkillInput,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as ServerConfig from "../../config.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as SkillService from "../SkillService.ts";
import { installExternalSkill, removeCheckout, restoreCheckout } from "./externalSkillCheckout.ts";
import { readExternalSkill } from "./externalSkillState.ts";
import { ExternalSkillError, isCheckout } from "./externalSkillGit.ts";
import { parseExternalSkillDeclaration } from "./externalSkillSource.ts";
import {
  deleteExternalSkillRecord,
  type ExternalSkillRecord,
  insertExternalSkillRecord,
  listExternalSkillRecords,
  readExternalSkillRecord,
  updateExternalSkillRecord,
} from "./externalSkillStore.ts";
import { startExternalSkillLoop } from "./externalSkillLoop.ts";
import { advanceCheckout, isCheckDue, type UpdatePolicy } from "./externalSkillUpdate.ts";
import { unlinkHarnessSkill } from "./harnessSkills.ts";

export interface ExternalSkillsServiceOptions {
  readonly homeDir?: string | undefined;
  readonly now?: (() => Date) | undefined;
  /** Checks skills in the background as their intervals pass. */
  readonly enableScheduler?: boolean | undefined;
}

export class ExternalSkillsService extends Context.Service<
  ExternalSkillsService,
  {
    readonly list: () => Effect.Effect<ReadonlyArray<ExternalSkill>>;
    readonly add: (
      input: AddExternalSkillInput,
    ) => Effect.Effect<ExternalSkill, ExternalSkillError>;
    readonly update: (
      id: string,
      input: UpdateExternalSkillInput,
    ) => Effect.Effect<ExternalSkill, ExternalSkillError>;
    /** Checks now, whatever the interval, and updates unless the skill is pinned or edited. */
    readonly check: (
      id: string,
      input?: CheckExternalSkillInput,
    ) => Effect.Effect<ExternalSkill, ExternalSkillError>;
    readonly remove: (
      id: string,
      options: { readonly force: boolean },
    ) => Effect.Effect<ReadonlyArray<ExternalSkill>, ExternalSkillError>;
    /** Checks every skill whose interval has passed. Failures are kept on the skill. */
    readonly checkDue: () => Effect.Effect<void>;
  }
>()("scuttle/server/ExternalSkillsService") {}

const manualPolicy = (
  record: ExternalSkillRecord,
  input: CheckExternalSkillInput | undefined,
): UpdatePolicy => (record.pinnedCommit === null || input?.force === true ? "install" : "report");

export const layer = (options: ExternalSkillsServiceOptions = {}) =>
  Layer.effect(
    ExternalSkillsService,
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const { db } = yield* Sqlite.SqliteDatabase;
      const skillService = yield* SkillService.SkillService;
      const homeDir = options.homeDir ?? NodeOS.homedir();
      const now = options.now ?? (() => new Date());
      const root = config.externalSkillsDir;
      // One change at a time, so a background update never races a removal of the same checkout.
      const mutations = yield* Semaphore.make(1);

      const requireRecord = (
        id: string,
      ): Effect.Effect<ExternalSkillRecord, ExternalSkillError> => {
        const record = readExternalSkillRecord(db, id);
        return record === null
          ? Effect.fail(
              new ExternalSkillError({
                reason: "not-found",
                detail: `No external skill named “${id}”.`,
              }),
            )
          : Effect.succeed(record);
      };

      const list = () => Effect.forEach(listExternalSkillRecords(db), readExternalSkill);

      const assertIdIsFree = Effect.fn("ExternalSkillsService.assertIdIsFree")(function* (
        id: string,
      ) {
        const isTaken =
          readExternalSkillRecord(db, id) !== null ||
          NodeFS.existsSync(NodePath.join(root, id)) ||
          NodeFS.existsSync(NodePath.join(config.personalSkillsDir, id));
        if (!isTaken) return;

        return yield* new ExternalSkillError({
          reason: "conflict",
          detail: `You already have a skill named “${id}”. Choose another name.`,
        });
      });

      const add = Effect.fn("ExternalSkillsService.add")(function* (input: AddExternalSkillInput) {
        const parsed = parseExternalSkillDeclaration(input);
        if (!parsed.ok) {
          return yield* new ExternalSkillError({ reason: "invalid", detail: parsed.reason });
        }
        const declaration = parsed.value;
        yield* assertIdIsFree(declaration.id);

        const installed = yield* installExternalSkill(root, declaration);
        const createdAt = now().toISOString();
        const record: ExternalSkillRecord = {
          ...declaration,
          ...installed,
          pinnedCommit: null,
          availableCommit: null,
          lastCheckedAt: createdAt,
          lastError: null,
        };
        insertExternalSkillRecord(db, record, createdAt);

        yield* skillService.rescan();
        return yield* readExternalSkill(record);
      });

      const update = Effect.fn("ExternalSkillsService.update")(function* (
        id: string,
        input: UpdateExternalSkillInput,
      ) {
        const record = yield* requireRecord(id);
        const next: ExternalSkillRecord = {
          ...record,
          activation: input.activation ?? record.activation,
          autoUpdate: input.autoUpdate ?? record.autoUpdate,
          checkIntervalHours: input.checkIntervalHours ?? record.checkIntervalHours,
          ...(input.pinned === undefined
            ? {}
            : { pinnedCommit: input.pinned ? record.commit : null }),
        };
        updateExternalSkillRecord(db, next);

        if (next.activation !== record.activation) yield* skillService.rescan();
        return yield* readExternalSkill(next);
      });

      const runCheck = Effect.fn("ExternalSkillsService.runCheck")(function* (
        record: ExternalSkillRecord,
        policy: UpdatePolicy,
      ) {
        const checkedAt = now().toISOString();
        const next = yield* advanceCheckout(record, policy).pipe(
          Effect.tapError((error) =>
            Effect.sync(() =>
              updateExternalSkillRecord(db, {
                ...record,
                lastCheckedAt: checkedAt,
                // A dirty tree is read live, so it needs no stored error that could go stale.
                lastError: error.reason === "dirty" ? null : error.detail,
              }),
            ),
          ),
        );
        updateExternalSkillRecord(db, { ...next, lastCheckedAt: checkedAt, lastError: null });

        if (next.commit !== record.commit) yield* skillService.rescan();
      });

      const check = Effect.fn("ExternalSkillsService.check")(function* (
        id: string,
        input?: CheckExternalSkillInput,
      ) {
        const record = yield* requireRecord(id);
        if (!NodeFS.existsSync(record.checkoutPath)) {
          yield* restoreCheckout(record);
          yield* skillService.rescan();
        }

        yield* runCheck(record, manualPolicy(record, input));
        return yield* requireRecord(id).pipe(Effect.flatMap(readExternalSkill));
      });

      const remove = Effect.fn("ExternalSkillsService.remove")(function* (
        id: string,
        removeOptions: { readonly force: boolean },
      ) {
        const record = yield* requireRecord(id);
        const unlink = () => unlinkHarnessSkill({ id, source: record.checkoutPath, homeDir });
        yield* removeCheckout(record, { ...removeOptions, beforeDelete: unlink });
        deleteExternalSkillRecord(db, id);

        yield* skillService.rescan();
        return yield* list();
      });

      const checkDue = Effect.fn("ExternalSkillsService.checkDue")(function* () {
        for (const { id } of listExternalSkillRecords(db)) {
          yield* mutations.withPermit(
            Effect.gen(function* () {
              const record = readExternalSkillRecord(db, id);
              if (record === null || !isCheckDue(record, now())) return;
              if (!isCheckout(record.checkoutPath)) return;

              yield* runCheck(record, record.autoUpdate ? "install" : "report");
            }).pipe(
              Effect.catch((error) =>
                Effect.logWarning(`Could not update external skill ${id}: ${error.detail}`),
              ),
            ),
          );
        }
      });

      if (options.enableScheduler === true) yield* startExternalSkillLoop(checkDue());

      return ExternalSkillsService.of({
        list,
        add: (input) => mutations.withPermit(add(input)),
        update: (id, input) => mutations.withPermit(update(id, input)),
        check: (id, input) => mutations.withPermit(check(id, input)),
        remove: (id, removeOptions) => mutations.withPermit(remove(id, removeOptions)),
        checkDue,
      });
    }),
  );
