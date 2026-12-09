import * as NodeFS from "node:fs";
import * as Effect from "effect/Effect";

type ScratchGit<E> = (args: ReadonlyArray<string>) => Effect.Effect<{ readonly stdout: string }, E>;

// `ls-files -v` tags assume-unchanged entries in lower case and skip-worktree ones with `S`.
const HIDES_EDITS = /(^|\0)[a-zS] /;

const copyIndex = (source: string, target: string) =>
  Effect.try(() => {
    const { atimeMs, mtimeMs } = NodeFS.statSync(source);
    NodeFS.copyFileSync(source, target);
    // A newer mtime on the copy would make git trust entries it should re-read ("racy git").
    NodeFS.utimesSync(target, atimeMs / 1000, (Math.floor(mtimeMs) - 1) / 1000);
  });

/**
 * Fills the scratch index with `headOid`, keeping the real index's file stats so that `git add`
 * only reads changed files. The entries match a plain `read-tree`.
 */
export const seedScratchIndex = <E>(input: {
  readonly git: ScratchGit<E>;
  readonly sourceIndex: string;
  readonly scratchIndex: string;
  readonly headOid: string;
}) => {
  const { git, scratchIndex, headOid } = input;
  const readHeadFromScratch = Effect.suspend(() => {
    NodeFS.rmSync(scratchIndex, { force: true });
    return Effect.asVoid(git(["read-tree", headOid]));
  });

  return copyIndex(input.sourceIndex, scratchIndex).pipe(
    Effect.andThen(git(["read-tree", "--reset", headOid])),
    Effect.andThen(git(["ls-files", "-v", "-z"])),
    Effect.flatMap(({ stdout }) => (HIDES_EDITS.test(stdout) ? readHeadFromScratch : Effect.void)),
    Effect.catch(() => readHeadFromScratch),
  );
};
