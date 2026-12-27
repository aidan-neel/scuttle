import type { ForgeKind } from "@scuttle/contracts";
import type { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as GitService from "../GitService.ts";
import type { CommandRunner } from "../gitForge/processRunner.ts";
import type * as ProjectService from "../ProjectService.ts";
import type * as ThreadService from "../ThreadService.ts";
import type { GithubHttp } from "./githubHttp.ts";
import { listGithubPrsForBranch } from "./githubPrRead.ts";
import { parsePrUrl } from "./prPolling.ts";
import { defaultPrUrl } from "./prWatchRows.ts";

export interface PrTargetInput {
  readonly threadId?: ThreadId;
  readonly projectId?: ProjectId;
  readonly url?: string;
  readonly repo?: string;
  readonly number?: number;
}

export interface SavedPrTarget {
  readonly forge: ForgeKind;
  readonly repo: string;
  readonly number: number;
  readonly url: string;
  readonly projectId: ProjectId;
}

export interface ResolvedPrTarget {
  readonly forge: ForgeKind;
  readonly repo: string;
  readonly number: number;
  readonly url: string;
  readonly projectId: ProjectId | undefined;
  readonly cwd?: string;
}

export interface ResolveOptions {
  readonly preferSaved: boolean;
  readonly requireThread: boolean;
}

export const makePrTargetResolver = <E>(deps: {
  readonly threads: ThreadService.ThreadService["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly git: GitService.GitService["Service"];
  readonly runner: CommandRunner;
  readonly githubFor: (host: string | null) => GithubHttp | undefined;
  readonly savedTargets: (threadId: ThreadId) => ReadonlyArray<SavedPrTarget>;
  readonly fail: (reason: "invalid" | "not-found", detail: string) => E;
}) =>
  Effect.fn("PrWatchService.resolveTarget")(function* (input: PrTargetInput, opts: ResolveOptions) {
    let cwd: string | undefined;
    let projectId = input.projectId;
    if (input.threadId) {
      const thread = yield* deps.threads
        .get(input.threadId)
        .pipe(
          Effect.catch((err) =>
            opts.requireThread
              ? Effect.fail(deps.fail("not-found", err.message))
              : Effect.succeed(null),
          ),
        );
      if (thread) {
        cwd = thread.cwd;
        projectId = thread.projectId;
      }
    } else if (input.projectId) {
      const p = yield* deps.projects.get(input.projectId).pipe(Effect.option);
      cwd = p._tag === "Some" ? p.value.path : undefined;
    }
    const ok = (
      forge: ForgeKind,
      repo: string,
      number: number,
      url: string,
      pid = projectId,
    ): ResolvedPrTarget => ({ forge, repo, number, url, projectId: pid, ...(cwd ? { cwd } : {}) });
    if (input.url) {
      const parsed = parsePrUrl(input.url);
      if (parsed) return ok(parsed.forge, parsed.repo, parsed.number, parsed.url);
      return yield* Effect.fail(
        deps.fail("invalid", `Invalid GitHub/GitLab PR URL: "${input.url}".`),
      );
    }
    if (opts.preferSaved && input.threadId) {
      const saved = deps.savedTargets(input.threadId);
      const match =
        input.number !== undefined ? saved.find((s) => s.number === input.number) : saved[0];
      if (match && (!input.repo || input.repo === match.repo))
        return ok(match.forge, match.repo, match.number, match.url, match.projectId);
    }
    const gitStatus = cwd ? yield* deps.git.status(cwd, { github: [], gitlab: [] }) : null;
    const r = gitStatus?.kind === "repo" ? gitStatus.remote : null;
    const inferred =
      r && (r.forge === "github" || r.forge === "gitlab") && r.owner && r.repo
        ? { forge: r.forge, repo: `${r.owner}/${r.repo}` }
        : null;
    const repo = input.repo || inferred?.repo;
    if (repo !== undefined && input.number !== undefined) {
      const forge = inferred?.forge ?? "github";
      return ok(forge, repo, input.number, defaultPrUrl(forge, repo, input.number));
    }
    const github = inferred?.forge === "github" ? deps.githubFor(r?.host ?? null) : undefined;
    const branch = gitStatus?.kind === "repo" ? gitStatus.branch : null;
    if (github && inferred && branch) {
      const prs = yield* listGithubPrsForBranch(github, inferred.repo, branch).pipe(
        Effect.catch(() => Effect.succeed([])),
      );
      const url = (prs.find((pr) => pr.state === "open") ?? prs[0])?.url;
      const detected = url ? parsePrUrl(url) : null;
      if (detected) return ok(detected.forge, detected.repo, detected.number, detected.url);
    } else if (cwd && inferred) {
      const prView = yield* deps.runner(
        inferred.forge === "gitlab"
          ? ["glab", "mr", "view", "-F", "json"]
          : ["gh", "pr", "view", "--json", "url,number"],
        { cwd, timeoutMs: 20_000 },
      );
      if (prView.exitCode === 0) {
        try {
          const raw: unknown = JSON.parse(prView.stdout);
          const url =
            typeof raw === "object" && raw !== null
              ? (Reflect.get(raw, "url") ?? Reflect.get(raw, "web_url"))
              : null;
          const detected = typeof url === "string" ? parsePrUrl(url) : null;
          if (detected) return ok(detected.forge, detected.repo, detected.number, detected.url);
        } catch {}
      }
    }
    return yield* Effect.fail(
      deps.fail(
        "invalid",
        "Provide a PR url, or repo and number, or run from a branch with an open PR.",
      ),
    );
  });
