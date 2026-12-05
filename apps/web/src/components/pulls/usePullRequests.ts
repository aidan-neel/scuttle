import { describeApiError } from "@scuttle/client-runtime";
import type { PrWatch, Project } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getGitApi } from "@/components/git/gitApi.ts";
import { upsertById } from "@/lib/collections.ts";
import { getPlatformApi, usePlatformEvents } from "@/lib/platformEvents.ts";
import { type PullRequestEntry, pullRequestKey } from "./pullRequestGroups.ts";

export interface ProjectFailure {
  readonly projectName: string;
  readonly message: string;
}

export type PullRequestListState =
  | { readonly kind: "loading" }
  | {
      readonly kind: "ready";
      readonly entries: ReadonlyArray<PullRequestEntry>;
      readonly failures: ReadonlyArray<ProjectFailure>;
    };

type ProjectResult =
  | { readonly kind: "ok"; readonly entries: ReadonlyArray<PullRequestEntry> }
  | { readonly kind: "failed"; readonly failure: ProjectFailure };

let cachedList: PullRequestListState | null = null;

const loadProject = async (project: Project): Promise<ProjectResult> => {
  try {
    const api = await getGitApi();
    const list = await api.listPullRequests({ projectId: project.id });
    const entries = list.items.map((pull) => ({
      key: pullRequestKey(project.id, pull.number),
      projectId: project.id,
      projectName: project.name,
      forge: list.forge,
      repo: list.repo,
      pull,
    }));
    return { kind: "ok", entries };
  } catch (error) {
    const message = describeApiError(error, "Could not load pull requests.");
    return { kind: "failed", failure: { projectName: project.name, message } };
  }
};

const loadAll = async (projects: ReadonlyArray<Project>): Promise<PullRequestListState> => {
  const results = await Promise.all(projects.map(loadProject));
  const entries = results.flatMap((result) => (result.kind === "ok" ? result.entries : []));
  const failures = results.flatMap((result) => (result.kind === "failed" ? [result.failure] : []));

  return { kind: "ready", entries, failures };
};

export function usePullRequestList(projects: ReadonlyArray<Project>) {
  const [state, setState] = useState<PullRequestListState>(() => cachedList ?? { kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [revision, setRevision] = useState(0);
  const repoProjects = projects.filter((project) => project.isGitRepo);
  const projectKey = repoProjects.map((project) => project.id).join(",");

  useEffect(() => {
    let active = true;
    setRefreshing(true);
    void loadAll(repoProjects).then((next) => {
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
