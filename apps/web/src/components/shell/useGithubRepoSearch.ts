import { describeApiError } from "@scuttle/client-runtime";
import type { GithubRepo } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getGitApi } from "@/components/git/gitApi.ts";
import { needsGithubSignIn, sortByRecentlyPushed } from "./githubRepos.ts";

export const REPO_SEARCH_DEBOUNCE_MS = 250;

export type RepoSearch =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly items: ReadonlyArray<GithubRepo> }
  | { readonly kind: "signed-out" }
  | { readonly kind: "error"; readonly message: string };

export function useGithubRepoSearch(query: string, enabled: boolean) {
  const [result, setResult] = useState<RepoSearch>({ kind: "loading" });
  const [pending, setPending] = useState(false);
  const [revision, setRevision] = useState(0);
  const trimmed = query.trim();

  useEffect(() => {
    if (!enabled) return;
    let active = true;

    const load = async () => {
      setPending(true);
      try {
        const api = await getGitApi();
        const list = await api.listGithubRepos(trimmed);
        if (active) setResult({ kind: "ready", items: sortByRecentlyPushed(list.items) });
      } catch (error) {
        if (!active) return;
        setResult(
          needsGithubSignIn(error)
            ? { kind: "signed-out" }
            : {
                kind: "error",
                message: describeApiError(error, "Could not load your GitHub repositories."),
              },
        );
      }
      if (active) setPending(false);
    };

    const timer = setTimeout(() => void load(), trimmed.length > 0 ? REPO_SEARCH_DEBOUNCE_MS : 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [trimmed, enabled, revision]);

  const reload = () => {
    setResult({ kind: "loading" });
    setRevision((value) => value + 1);
  };

  return { result, pending, reload };
}
