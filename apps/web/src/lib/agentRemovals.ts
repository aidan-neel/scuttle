import { describeApiError } from "@scuttle/client-runtime";
import { useSyncExternalStore } from "react";

export type AgentRemovalNotice = {
  readonly id: string;
  readonly name: string;
} & (
  | { readonly kind: "removing" }
  | { readonly kind: "removed" }
  | { readonly kind: "failed"; readonly detail: string }
);

interface AgentRemovalRequest {
  readonly id: string;
  readonly name: string;
  readonly run: () => Promise<void>;
}

let notices: ReadonlyArray<AgentRemovalNotice> = [];
/** Agents being removed or already gone. A synced copy can outlive its agent, so ids stay here. */
let goneIds: ReadonlySet<string> = new Set();
const requests = new Map<string, AgentRemovalRequest>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

const publish = () => {
  for (const listener of listeners) listener();
};

const setNotice = (notice: AgentRemovalNotice) => {
  notices = notices.some(({ id }) => id === notice.id)
    ? notices.map((current) => (current.id === notice.id ? notice : current))
    : [...notices, notice];
};

/** Hides the agent at once and removes it in the background. A failure brings the agent back. */
export const startAgentRemoval = async (request: AgentRemovalRequest): Promise<void> => {
  const { id, name, run } = request;
  if (goneIds.has(id)) return;

  goneIds = new Set([...goneIds, id]);
  requests.set(id, request);
  setNotice({ kind: "removing", id, name });
  publish();

  try {
    await run();
  } catch (error) {
    goneIds = new Set([...goneIds].filter((goneId) => goneId !== id));
    setNotice({
      kind: "failed",
      id,
      name,
      detail: describeApiError(error, "The agent is still here."),
    });
    publish();
    return;
  }

  requests.delete(id);
  setNotice({ kind: "removed", id, name });
  publish();
};

export const retryAgentRemoval = (id: string): void => {
  const request = requests.get(id);
  if (request !== undefined) void startAgentRemoval(request);
};

export const dismissAgentRemoval = (id: string): void => {
  if (!goneIds.has(id)) requests.delete(id);
  notices = notices.filter((notice) => notice.id !== id);
  publish();
};

export const useAgentRemovalNotices = (): ReadonlyArray<AgentRemovalNotice> =>
  useSyncExternalStore(subscribe, () => notices);

export const useGoneAgentIds = (): ReadonlySet<string> =>
  useSyncExternalStore(subscribe, () => goneIds);
