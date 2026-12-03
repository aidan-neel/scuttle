import * as Effect from "effect/Effect";
import { describeRemote, type KnownForgeHosts } from "../gitForge/gitParse.ts";
import { type CommandRunner, runCommand } from "../gitForge/processRunner.ts";
import type { RepoKey } from "./linkStore.ts";

export type RemoteResolution =
  | { readonly kind: "github"; readonly repo: RepoKey }
  | { readonly kind: "not-github"; readonly reason: "not-a-repo" | "no-remote" | "other-forge" };

const REMOTE_LINE = /^remote\.(.+)\.url (.+)$/;

export type ReadRemotes = (
  cwd: string,
) => Effect.Effect<ReadonlyMap<string, string> | "not-a-repo">;

export const readGitRemotes =
  (runner: CommandRunner = runCommand): ReadRemotes =>
  (cwd) =>
    Effect.gen(function* () {
      const result = yield* runner(["git", "config", "--get-regexp", "^remote\\..*\\.url$"], {
        cwd,
        timeoutMs: 10_000,
      });
      if (result.exitCode !== 0 && result.exitCode !== 1) return "not-a-repo" as const;
      const remotes = new Map<string, string>();
      for (const line of result.stdout.split(/\r?\n/)) {
        const match = REMOTE_LINE.exec(line.trim());
        if (match !== null && !remotes.has(match[1]!)) remotes.set(match[1]!, match[2]!);
      }
      return remotes;
    });

export const resolveGithubRepo = (readRemotes: ReadRemotes, cwd: string, known: KnownForgeHosts) =>
  Effect.gen(function* () {
    const remotes = yield* readRemotes(cwd);
    if (remotes === "not-a-repo") {
      return { kind: "not-github", reason: "not-a-repo" } satisfies RemoteResolution;
    }
    const name = remotes.has("origin") ? "origin" : remotes.keys().next().value;
    if (name === undefined)
      return { kind: "not-github", reason: "no-remote" } satisfies RemoteResolution;
    const remote = describeRemote(name, remotes.get(name)!, known);
    if (
      remote.forge !== "github" ||
      remote.host === null ||
      remote.owner === null ||
      remote.repo === null ||
      remote.owner.includes("/")
    ) {
      return { kind: "not-github", reason: "other-forge" } satisfies RemoteResolution;
    }
    return {
      kind: "github",
      repo: {
        host: remote.host.toLowerCase(),
        owner: remote.owner.toLowerCase(),
        repo: remote.repo.toLowerCase(),
      },
    } satisfies RemoteResolution;
  });
