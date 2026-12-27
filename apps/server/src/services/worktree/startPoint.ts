import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { runCommand } from "../gitForge/processRunner.ts";
import { isValidBranchName, refExists, runGit } from "./gitWorktree.ts";

const FETCH_TIMEOUT_MS = 20_000;
const HEADS = "refs/heads/";

export interface StartPoint {
  readonly ref: string;
  readonly fromOrigin: boolean;
}

export class UnknownBranch extends Schema.TaggedError<UnknownBranch>()("UnknownBranch", {
  message: Schema.String,
}) {}

interface RemoteBranch {
  readonly remote: string;
  readonly branch: string;
}

type FetchOutcome = "fetched" | "missing" | "unreachable";

const HEAD: StartPoint = { ref: "HEAD", fromOrigin: false };

const readGitLine = (cwd: string, args: ReadonlyArray<string>) =>
  runGit(cwd, args).pipe(Effect.map((res) => (res.exitCode === 0 ? res.stdout.trim() : "")));

const listRemotes = (repoRoot: string) =>
  readGitLine(repoRoot, ["remote"]).pipe(
    Effect.map((out) => out.split(/\r?\n/).filter((name) => name.length > 0)),
  );

export const pickBaseRemote = (input: {
  readonly remotes: ReadonlyArray<string>;
  readonly baseBranch: string;
  readonly upstreamRemote: string;
  readonly upstreamMerge: string;
  readonly hasLocalBranch: boolean;
}): RemoteBranch | null => {
  const { remotes, baseBranch } = input;
  const primary = remotes.includes("origin") ? "origin" : remotes[0];
  if (primary === undefined) return null;
  if (remotes.includes(input.upstreamRemote) && input.upstreamMerge.startsWith(HEADS)) {
    return { remote: input.upstreamRemote, branch: input.upstreamMerge.slice(HEADS.length) };
  }
  const qualified = input.hasLocalBranch
    ? undefined
    : remotes.find((remote) => baseBranch.startsWith(`${remote}/`));
  if (qualified !== undefined) {
    return { remote: qualified, branch: baseBranch.slice(qualified.length + 1) };
  }
  return { remote: primary, branch: baseBranch };
};

const resolveBaseRemote = Effect.fn("startPoint.resolveBaseRemote")(function* (
  repoRoot: string,
  baseBranch: string,
) {
  const remotes = yield* listRemotes(repoRoot);
  if (remotes.length === 0) return null;
  return pickBaseRemote({
    remotes,
    baseBranch,
    upstreamRemote: yield* readGitLine(repoRoot, [
      "config",
      "--get",
      `branch.${baseBranch}.remote`,
    ]),
    upstreamMerge: yield* readGitLine(repoRoot, ["config", "--get", `branch.${baseBranch}.merge`]),
    hasLocalBranch: yield* refExists(repoRoot, `${HEADS}${baseBranch}`),
  });
});

type RemoteStart =
  | { readonly kind: "found"; readonly start: StartPoint }
  | { readonly kind: "missing" }
  | { readonly kind: "unavailable" };

const UNAVAILABLE: RemoteStart = { kind: "unavailable" };

const fetchRemoteBranch = Effect.fn("startPoint.fetchRemoteBranch")(function* (
  repoRoot: string,
  target: RemoteBranch,
) {
  const refspec = `+${HEADS}${target.branch}:refs/remotes/${target.remote}/${target.branch}`;
  const res = yield* runCommand(
    ["git", "fetch", "--quiet", "--no-tags", "--", target.remote, refspec],
    { cwd: repoRoot, timeoutMs: FETCH_TIMEOUT_MS, env: { LC_ALL: "C" } },
  );
  if (res.exitCode === 0) return "fetched" satisfies FetchOutcome;
  return (/couldn't find remote ref/i.test(res.stderr) ? "missing" : "unreachable") as FetchOutcome;
});

const remoteStart = Effect.fn("startPoint.remoteStart")(function* (
  repoRoot: string,
  target: RemoteBranch,
) {
  if (!(yield* isValidBranchName(repoRoot, target.branch))) return UNAVAILABLE;
  const outcome = yield* fetchRemoteBranch(repoRoot, target);
  // A missing remote branch leaves a stale tracking ref behind, which must not become the base.
  if (outcome === "missing") return { kind: "missing" } satisfies RemoteStart;
  const ref = `${target.remote}/${target.branch}`;
  if (!(yield* refExists(repoRoot, `refs/remotes/${ref}`))) return UNAVAILABLE;
  return { kind: "found", start: { ref, fromOrigin: true } } satisfies RemoteStart;
});

const remoteDefaultStart = Effect.fn("startPoint.remoteDefaultStart")(function* (
  repoRoot: string,
  startFromOrigin: boolean,
  knownMissing: RemoteBranch | null,
) {
  const remotes = yield* listRemotes(repoRoot);
  const remote = remotes.includes("origin") ? "origin" : remotes[0];
  if (remote === undefined) return null;
  const target = yield* readGitLine(repoRoot, [
    "symbolic-ref",
    "--quiet",
    `refs/remotes/${remote}/HEAD`,
  ]);
  const prefix = `refs/remotes/${remote}/`;
  if (!target.startsWith(prefix)) return null;
  const branch = target.slice(prefix.length);
  if (knownMissing?.remote === remote && knownMissing.branch === branch) return null;
  const fresh = startFromOrigin ? yield* remoteStart(repoRoot, { remote, branch }) : UNAVAILABLE;
  if (fresh.kind === "found") return fresh.start;
  if (fresh.kind === "missing") return null;
  return (yield* refExists(repoRoot, target))
    ? { ref: `${remote}/${branch}`, fromOrigin: false }
    : null;
});

export const resolveStartPoint = Effect.fn("startPoint.resolveStartPoint")(function* (input: {
  readonly repoRoot: string;
  readonly baseBranch: string;
  readonly startFromOrigin: boolean;
}) {
  const { repoRoot, baseBranch, startFromOrigin } = input;
  if (baseBranch.startsWith("-") || baseBranch.trim().length === 0) return HEAD;

  const target = startFromOrigin ? yield* resolveBaseRemote(repoRoot, baseBranch) : null;
  const fromRemote = target === null ? UNAVAILABLE : yield* remoteStart(repoRoot, target);
  if (fromRemote.kind === "found") return fromRemote.start;

  // After the remote reports the branch gone, only a local branch may stand in for it.
  const local = fromRemote.kind === "missing" ? `${HEADS}${baseBranch}` : baseBranch;
  if (yield* refExists(repoRoot, local)) return { ref: baseBranch, fromOrigin: false };

  const knownMissing = fromRemote.kind === "missing" ? target : null;
  return (yield* remoteDefaultStart(repoRoot, startFromOrigin, knownMissing)) ?? HEAD;
});

/** Starts from a branch someone asked for by name, and fails rather than pick another one. */
export const resolveRequestedStart = Effect.fn("startPoint.resolveRequestedStart")(
  function* (input: {
    readonly repoRoot: string;
    readonly branch: string;
    readonly startFromOrigin: boolean;
  }) {
    const { repoRoot, branch, startFromOrigin } = input;
    const local: StartPoint = { ref: branch, fromOrigin: false };
    if (!(yield* isValidBranchName(repoRoot, branch))) {
      // HEAD and commit expressions are not branch names, but they do name a start.
      if (!branch.startsWith("-") && (yield* refExists(repoRoot, branch))) return local;
      return yield* new UnknownBranch({ message: `"${branch}" is not a valid branch name.` });
    }

    if (!startFromOrigin && (yield* refExists(repoRoot, branch))) return local;

    const target = yield* resolveBaseRemote(repoRoot, branch);
    const fromRemote = target === null ? UNAVAILABLE : yield* remoteStart(repoRoot, target);
    if (fromRemote.kind === "found") return fromRemote.start;

    const localRef = fromRemote.kind === "missing" ? `${HEADS}${branch}` : branch;
    if (yield* refExists(repoRoot, localRef)) return local;

    const elsewhere =
      target === null
        ? ", and this repository has no remote"
        : fromRemote.kind === "missing"
          ? ` or on ${target.remote}`
          : `, and ${target.remote} could not be reached to look for it`;
    return yield* new UnknownBranch({
      message: `Branch "${branch}" was not found locally${elsewhere}. Check the name, or push the branch first.`,
    });
  },
);
