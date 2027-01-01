import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import {
  assertUpdatable,
  ExternalSkillError,
  fastForward,
  fetchLatest,
  isCheckout,
  moveCleanCheckoutTo,
  readHead,
} from "./externalSkillGit.ts";
import type { ExternalSkillRecord } from "./externalSkillStore.ts";
import { loadSkillFolder } from "./personalSkills.ts";

const HOUR_MS = 60 * 60 * 1000;

/** `report` only notes that a newer commit exists. `install` fast-forwards to it. */
export type UpdatePolicy = "report" | "install";

/** Whether the background check should look at this skill. Pinned skills are left alone. */
export const isCheckDue = (record: ExternalSkillRecord, now: Date): boolean => {
  if (record.pinnedCommit !== null) return false;
  if (record.lastCheckedAt === null) return true;

  const elapsed = now.getTime() - new Date(record.lastCheckedAt).getTime();
  return elapsed >= record.checkIntervalHours * HOUR_MS;
};

/** Fails when the folder no longer holds a skill Scuttle can load. */
export const assertLoadableSkill = (
  checkoutPath: string,
): Effect.Effect<void, ExternalSkillError> => {
  const loaded = loadSkillFolder(NodePath.dirname(checkoutPath), NodePath.basename(checkoutPath));
  if (loaded.kind === "skill") return Effect.void;

  const detail =
    loaded.kind === "error" ? loaded.error.reason : "The repository has no SKILL.md at its root.";
  return Effect.fail(new ExternalSkillError({ reason: "invalid", detail }));
};

const installFetched = Effect.fn("externalSkillUpdate.installFetched")(function* (
  path: string,
  previous: string,
) {
  yield* fastForward(path);
  yield* assertLoadableSkill(path).pipe(Effect.tapError(() => moveCleanCheckoutTo(path, previous)));
  return yield* readHead(path);
});

/** Fetches the skill's branch and returns the record as it should be stored afterwards. */
export const advanceCheckout = Effect.fn("externalSkillUpdate.advanceCheckout")(function* (
  record: ExternalSkillRecord,
  policy: UpdatePolicy,
) {
  const path = record.checkoutPath;
  if (!isCheckout(path)) {
    return yield* new ExternalSkillError({
      reason: "conflict",
      detail: "The skill's folder is no longer a Git checkout.",
    });
  }
  yield* assertUpdatable({ path, repoUrl: record.repoUrl, branch: record.branch });

  const head = yield* readHead(path);
  const latest = yield* fetchLatest(path, record.branch);
  if (latest === head) return { ...record, commit: head, availableCommit: null };
  if (policy === "report") return { ...record, commit: head, availableCommit: latest };

  const commit = yield* installFetched(path, head);
  return {
    ...record,
    commit,
    availableCommit: null,
    pinnedCommit: record.pinnedCommit === null ? null : commit,
  };
});
