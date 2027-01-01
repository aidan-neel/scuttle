import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import {
  cloneRepository,
  ExternalSkillError,
  isCheckout,
  listChangedFiles,
  moveCleanCheckoutTo,
  readBranch,
  readHead,
} from "./externalSkillGit.ts";
import type { ExternalSkillDeclaration } from "./externalSkillSource.ts";
import type { ExternalSkillRecord } from "./externalSkillStore.ts";
import { assertLoadableSkill } from "./externalSkillUpdate.ts";

const STAGING_DIR = ".staging";

const deleteFolder = (path: string): void =>
  NodeFS.rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

const diskFailure = (action: string) => (cause: unknown) =>
  new ExternalSkillError({
    reason: "git-failed",
    detail: `${action}: ${cause instanceof Error ? cause.message : String(cause)}`,
  });

/** Clones beside the final folder and moves it in only once `verify` passes. */
const cloneInto = Effect.fn("externalSkillCheckout.cloneInto")(function* <A>(input: {
  readonly repoUrl: string;
  readonly branch: string | null;
  readonly checkoutPath: string;
  readonly verify: (stagedPath: string) => Effect.Effect<A, ExternalSkillError>;
}) {
  const stagingRoot = NodePath.join(
    NodePath.dirname(input.checkoutPath),
    STAGING_DIR,
    crypto.randomUUID(),
  );
  const staged = NodePath.join(stagingRoot, NodePath.basename(input.checkoutPath));

  return yield* Effect.gen(function* () {
    yield* Effect.try({
      try: () => NodeFS.mkdirSync(stagingRoot, { recursive: true }),
      catch: diskFailure("Could not create the skills folder"),
    });
    yield* cloneRepository({
      repoUrl: input.repoUrl,
      branch: input.branch,
      destination: staged,
    });
    const verified = yield* input.verify(staged);
    yield* Effect.try({
      try: () => NodeFS.renameSync(staged, input.checkoutPath),
      catch: diskFailure("Could not move the skill into place"),
    });
    return verified;
  }).pipe(Effect.ensuring(Effect.sync(() => deleteFolder(stagingRoot))));
});

export const installExternalSkill = (
  root: string,
  declaration: ExternalSkillDeclaration,
): Effect.Effect<
  { readonly branch: string; readonly commit: string; readonly checkoutPath: string },
  ExternalSkillError
> => {
  const checkoutPath = NodePath.join(root, declaration.id);

  return cloneInto({
    repoUrl: declaration.repoUrl,
    branch: declaration.branch,
    checkoutPath,
    verify: (staged) =>
      Effect.gen(function* () {
        yield* assertLoadableSkill(staged);
        return { branch: yield* readBranch(staged), commit: yield* readHead(staged), checkoutPath };
      }),
  });
};

/** Clones a skill whose folder was deleted again, at the commit Scuttle last had. */
export const restoreCheckout = (record: ExternalSkillRecord) =>
  cloneInto({
    repoUrl: record.repoUrl,
    branch: record.branch,
    checkoutPath: record.checkoutPath,
    verify: (staged) =>
      Effect.gen(function* () {
        yield* moveCleanCheckoutTo(staged, record.commit);
        yield* assertLoadableSkill(staged);
      }),
  });

const assertDeletable = Effect.fn("externalSkillCheckout.assertDeletable")(function* (
  path: string,
) {
  if (!NodeFS.existsSync(path)) return;
  const changedFiles = isCheckout(path) ? yield* listChangedFiles(path) : ["."];
  if (changedFiles.length === 0) return;

  return yield* new ExternalSkillError({
    reason: "dirty",
    detail: "The checkout has local edits. Removing it deletes them.",
  });
});

export const removeCheckout = Effect.fn("externalSkillCheckout.removeCheckout")(function* (
  record: ExternalSkillRecord,
  options: { readonly force: boolean; readonly beforeDelete: () => void },
) {
  if (!options.force) yield* assertDeletable(record.checkoutPath);

  yield* Effect.try({
    try: () => {
      options.beforeDelete();
      deleteFolder(record.checkoutPath);
    },
    catch: diskFailure("Could not delete the checkout"),
  });
});
