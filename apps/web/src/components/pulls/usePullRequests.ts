import { describeApiError } from "@scuttle/client-runtime";
import type { PrWatch, Project } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getGitApi } from "@/components/git/gitApi.ts";
import { upsertById } from "@/lib/collections.ts";
import { getPlatformApi, usePlatformEvents } from "@/lib/platformEvents.ts";
import { loadPullRequests, type PullRequestListState } from "./pullRequestLoad.ts";

let cachedList: PullRequestListState | null = null;
let cachedFor = { projectKey: "", at: 0 };
let cachedWatches: ReadonlyArray<PrWatch> = [];

const failedList = (error: unknown): PullRequestListState => ({
  kind: "ready",
  entries: [],
  failures: [
    {
      projectName: "Pull requests",
      message: describeApiError(error, "Could not load pull requests."),
    },
  ],
  loaded: 0,
  capped: [],
});

interface PullRequestListOptions {
  /** A glance reuses a list this fresh and skips checkouts that are not signed in. */
  readonly glanceMs?: number;
}

const isFresh = (projectKey: string, glanceMs: number | undefined) =>
  glanceMs !== undefined &&
  cachedFor.projectKey === projectKey &&
  Date.now() - cachedFor.at < glanceMs;

export function usePullRequestList(
  projects: ReadonlyArray<Project>,
  { glanceMs }: PullRequestListOptions = {},
) {
  const [state, setState] = useState<PullRequestListState>(() => cachedList ?? { kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [revision, setRevision] = useState(0);
  const repoProjects = projects.filter((project) => project.isGitRepo);
  const projectKey = repoProjects.map((project) => project.id).join(",");

  useEffect(() => {
    if (revision === 0 && isFresh(projectKey, glanceMs)) return;
    let active = true;
    setRefreshing(true);
    void getGitApi()
      .then((api) => loadPullRequests(api, repoProjects, { signedInOnly: glanceMs !== undefined }))
      .then((next) => {
        cachedList = next;
        cachedFor = { projectKey, at: Date.now() };
        if (!active) return;
        setState(next);
        setRefreshing(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setState((current) => (current.kind === "loading" ? failedList(error) : current));
        setRefreshing(false);
      });
    return () => {
      active = false;
    };
  }, [projectKey, revision]);

  return { state, refreshing, refresh: () => setRevision((value) => value + 1) };
}

export function usePrWatches(): ReadonlyArray<PrWatch> {
  const [watches, setWatchesState] = useState(cachedWatches);
  const setWatches = (update: (current: ReadonlyArray<PrWatch>) => ReadonlyArray<PrWatch>) => {
    cachedWatches = update(cachedWatches);
    setWatchesState(cachedWatches);
  };

  useEffect(() => {
    let active = true;
    void getPlatformApi()
      .then((api) => api.listPrWatches())
      .then((items) => {
        cachedWatches = items;
        if (active) setWatchesState(items);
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
