import type { ExternalSkill, ExternalSkillState } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { isCheckout, listChangedFiles } from "./externalSkillGit.ts";
import type { ExternalSkillRecord } from "./externalSkillStore.ts";

const readState = (record: ExternalSkillRecord): Effect.Effect<ExternalSkillState> => {
  if (!isCheckout(record.checkoutPath)) return Effect.succeed({ kind: "missing" });

  return listChangedFiles(record.checkoutPath).pipe(
    Effect.map((changedFiles): ExternalSkillState => {
      if (changedFiles.length > 0) return { kind: "dirty", changedFiles };
      if (record.lastError !== null) return { kind: "error", detail: record.lastError };
      if (record.availableCommit !== null) {
        return { kind: "update-available", commit: record.availableCommit };
      }
      return { kind: "current" };
    }),
    Effect.catch((error) => Effect.succeed({ kind: "error" as const, detail: error.detail })),
  );
};

/** The skill as clients see it, with the state its checkout is in right now. */
export const readExternalSkill = (record: ExternalSkillRecord): Effect.Effect<ExternalSkill> =>
  readState(record).pipe(
    Effect.map((state) => ({
      id: record.id,
      repoUrl: record.repoUrl,
      branch: record.branch,
      activation: record.activation,
      autoUpdate: record.autoUpdate,
      checkIntervalHours: record.checkIntervalHours,
      pinnedCommit: record.pinnedCommit,
      commit: record.commit,
      path: record.checkoutPath,
      lastCheckedAt: record.lastCheckedAt,
      state,
    })),
  );
