import type { PrSnapshot } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describeRemote } from "../gitForge/gitParse.ts";
import type { CommandRunner } from "../gitForge/processRunner.ts";
import type { GithubAccess } from "./githubAccount.ts";
import { listGithubPrsForBranch } from "./githubPrRead.ts";
import { runCliJson } from "./prPolling.ts";
import type { PrPollingError } from "./prPollingError.ts";
import { toState } from "./prSnapshotModel.ts";

export interface BranchPr {
  readonly url: string;
  readonly state: PrSnapshot["state"];
  readonly headSha: string;
}

export interface BranchPrQuery {
  readonly cwd: string;
  readonly branch: string;
  /** The commit checked out for the branch, or null when it is not known. */
  readonly headSha: string | null;
}

const GhPrList = Schema.Array(
  Schema.Struct({ url: Schema.String, state: Schema.String, headRefOid: Schema.String }),
);
const GlabMrList = Schema.Array(
  Schema.Struct({
    web_url: Schema.String,
    state: Schema.String,
    sha: Schema.NullOr(Schema.String),
  }),
);

// A closed or merged PR can be left over from earlier work on the same branch name.
const pickCurrent = (prs: ReadonlyArray<BranchPr>, headSha: string | null): string | null =>
  (prs.find((pr) => pr.state === "open") ?? prs.find((pr) => pr.headSha === headSha))?.url ?? null;

/** Finds the branch's PR. Null means the forge answered and has none; a failed lookup fails. */
export const findPrForBranch = (
  runner: CommandRunner,
  access: Pick<GithubAccess, "githubFor" | "knownHosts">,
  { cwd, branch, headSha }: BranchPrQuery,
): Effect.Effect<string | null, PrPollingError> =>
  Effect.gen(function* () {
    const origin = yield* runner(["git", "remote", "get-url", "origin"], { cwd });
    const remote =
      origin.exitCode === 0
        ? describeRemote("origin", origin.stdout.trim(), access.knownHosts())
        : null;
    const repo = remote?.owner && remote.repo ? `${remote.owner}/${remote.repo}` : "";
    const target = { forge: "github", repo, number: 0, cwd } as const;

    if (remote?.forge === "gitlab") {
      const mrs = yield* runCliJson(
        runner,
        target,
        ["glab", "mr", "list", "--source-branch", branch, "--all", "-F", "json"],
        GlabMrList,
        "glab mr list",
      );
      const found = mrs.map((mr) => ({
        url: mr.web_url,
        state: toState(mr.state),
        headSha: mr.sha ?? "",
      }));
      return pickCurrent(found, headSha);
    }

    const github = access.githubFor(remote?.host ?? null);
    if (github) return pickCurrent(yield* listGithubPrsForBranch(github, repo, branch), headSha);

    const prs = yield* runCliJson(
      runner,
      target,
      ["gh", "pr", "list", "--head", branch, "--state", "all", "--json", "url,state,headRefOid"],
      GhPrList,
      "gh pr list",
    );
    const found = prs.map((pr) => ({
      url: pr.url,
      state: toState(pr.state),
      headSha: pr.headRefOid,
    }));
    return pickCurrent(found, headSha);
  });
