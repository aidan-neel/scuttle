import type { PrWatch, Project } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getGitApi } from "@/components/git/gitApi.ts";
import { upsertById } from "@/lib/collections.ts";
import { getPlatformApi, usePlatformEvents } from "@/lib/platformEvents.ts";
import { loadPullRequests, type PullRequestListState } from "./pullRequestLoad.ts";

let cachedList: PullRequestListState | null = null;

export function usePullRequestList(projects: ReadonlyArray<Project>) {
  const [state, setState] = useState<PullRequestListState>(() => cachedList ?? { kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [revision, setRevision] = useState(0);
  const repoProjects = projects.filter((project) => project.isGitRepo);
  const projectKey = repoProjects.map((project) => project.id).join(",");

  useEffect(() => {
    let active = true;
    setRefreshing(true);
    void getGitApi()
      .then((api) => loadPullRequests(api, repoProjects))
      .then((next) => {
        cachedList = next;
        if (!active) return;
        setState(next);
        setRefreshing(false);
      });
    return () => {
      active = false;
    };
  }, [projectKey, revision]);

  return { state, refreshing, refresh: () => setRevision((value) => value + 1) };
}

export function usePrWatches(): ReadonlyArray<PrWatch> {
  const [watches, setWatches] = useState<ReadonlyArray<PrWatch>>([]);

  useEffect(() => {
    let active = true;
    void getPlatformApi()
      .then((api) => api.listPrWatches())
      .then((items) => {
        if (active) setWatches(items);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  usePlatformEvents((event) => {
    if (event.kind === "prWatch.updated") {
      setWatches((current) => upsertById(current, event.watch));
    } else if (event.kind === "prWatch.deleted") {
      setWatches((current) => current.filter((watch) => watch.id !== event.watchId));
    }
  });

  return watches;
}
