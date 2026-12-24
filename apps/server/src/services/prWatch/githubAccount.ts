import type { ForgeAccountStore } from "../gitForge/forgeAccounts.ts";
import type { FetchFn } from "../gitForge/forgeHttp.ts";
import type { KnownForgeHosts } from "../gitForge/gitParse.ts";
import type { GithubHttp } from "./githubHttp.ts";
import { parsePrUrl, type PrTarget } from "./prPolling.ts";

export interface GithubAccess {
  /** The saved account for a host, or undefined when the forge CLI has to be used instead. */
  readonly githubFor: (host: string | null) => GithubHttp | undefined;
  readonly withGithub: <T extends PrTarget & { readonly url: string }>(target: T) => T;
  readonly knownHosts: () => KnownForgeHosts;
}

export const makeGithubAccess = (
  accounts: Pick<ForgeAccountStore, "get">,
  fetch: FetchFn,
): GithubAccess => {
  const githubFor = (host: string | null): GithubHttp | undefined => {
    const account = accounts.get("github");
    return account && host !== null && account.host.toLowerCase() === host.toLowerCase()
      ? { fetch, host: account.host, token: account.token }
      : undefined;
  };
  const hostsOf = (forge: "github" | "gitlab") => {
    const account = accounts.get(forge);
    return account ? [account.host.toLowerCase()] : [];
  };

  return {
    githubFor,
    withGithub: (target) => {
      if (target.forge !== "github") return target;
      const github = githubFor(parsePrUrl(target.url)?.host ?? null);
      return github ? { ...target, github } : target;
    },
    knownHosts: () => ({ github: hostsOf("github"), gitlab: hostsOf("gitlab") }),
  };
};
