import type { Database } from "bun:sqlite";
import type { AgentDelegation } from "@scuttle/contracts";
import { listPendingRemoteRequests } from "../environment/remote/remoteDelegationStore.ts";
import { formatPrLink } from "./agentLinks.ts";
import { inertTags, truncate } from "./agentText.ts";
import {
  formatDelegationLink,
  listActiveWorkers,
  readDelegationByChildThreadId,
} from "./agentWorkStore.ts";
import { describeModelFallback } from "./modelFallbackStore.ts";
import { listUncreatedDispatches } from "./workerDispatches.ts";

interface WorkerScope {
  readonly parentThreadId: string;
  readonly agentId?: string | undefined;
}

const MAX_TITLE_CHARS = 160;

const formatTitle = (title: string) =>
  inertTags(truncate(title.replace(/\s+/g, " ").trim(), MAX_TITLE_CHARS));

const formatWorker = (db: Database, worker: AgentDelegation, scope: WorkerScope): string => {
  const title = worker.key ? ` ${formatTitle(worker.title)}` : "";
  const machine = worker.remote ? ` on ${worker.remote.environment.name}` : "";
  const parent =
    worker.parentThreadId === scope.parentThreadId
      ? null
      : readDelegationByChildThreadId(db, worker.parentThreadId);
  const helper = parent ? ` (helper of ${parent.key ?? parent.title})` : "";
  const pr = worker.prUrl ? ` PR ${formatPrLink(worker.prUrl)}` : "";
  const moved = describeModelFallback(worker);
  return `- [${worker.status}] ${formatDelegationLink(worker)}${title}${machine}${helper}${pr}${moved ? `. ${moved}` : ""}`;
};

const formatUncreated = (db: Database, parentThreadId: string): ReadonlyArray<string> => {
  const dispatches = listUncreatedDispatches(db, parentThreadId).map(({ request }) => request);
  const titles = new Set(dispatches.map(({ title }) => title));
  const unconfirmed = listPendingRemoteRequests(db).filter(
    (request) =>
      request.parentThreadId === parentThreadId && !(request.title && titles.has(request.title)),
  );
  return [
    ...dispatches.map(
      ({ title, environmentId }) =>
        `- [starting] ${formatTitle(title)}${environmentId ? " on a linked machine" : ""} (no key yet)`,
    ),
    ...unconfirmed.map(
      ({ title, environment }) =>
        `- [unconfirmed] ${title ? formatTitle(title) : "A worker"} on ${environment.name} (no key yet)`,
    ),
  ];
};

/** One line per queued, running, or still starting worker, read from live state. */
export const formatActiveWorkers = (db: Database, scope: WorkerScope): ReadonlyArray<string> => [
  ...listActiveWorkers(db, scope).map((worker) => formatWorker(db, worker, scope)),
  ...formatUncreated(db, scope.parentThreadId),
];

/** The same list with its heading, or nothing when no worker is active. */
export const activeWorkersSection = (db: Database, scope: WorkerScope): ReadonlyArray<string> => {
  const workers = formatActiveWorkers(db, scope);
  return workers.length === 0
    ? []
    : ["Already queued or running, so do not start another worker for the same work:", ...workers];
};
