import type { Agent, Thread } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { type RingStatus, StatusRing } from "@/components/ui/StatusRing.tsx";
import { inboxClassOf, type InboxItem, threadOf } from "./inboxModel.ts";

export const ringFor = (item: InboxItem): RingStatus => {
  switch (inboxClassOf(item)) {
    case "approval":
    case "question":
      return "needs-input";
    case "stalled":
      return item.kind === "budget" ? "needs-input" : "failed";
    case "review":
      return item.kind === "pull" && item.readiness === "mergeable" ? "ready" : "needs-input";
  }
};

/** The agent a reader would recognize: the thread's own, or the lead whose crew it works in. */
export const ownerOf = (
  item: InboxItem,
  agents: ReadonlyArray<Agent>,
  parents: ReadonlyMap<string, Agent>,
): Agent | undefined => {
  if (item.kind === "issue") return agents.find((agent) => agent.id === item.issue.agentId);
  const thread: Thread | null = threadOf(item);
  if (thread === null) return undefined;
  return agents.find((agent) => agent.primaryThreadId === thread.id) ?? parents.get(thread.id);
};

export function InboxFace({
  item,
  owner,
}: {
  readonly item: InboxItem;
  readonly owner: Agent | undefined;
}) {
  return (
    <span className="flex size-5 shrink-0 items-center justify-center">
      {owner === undefined ? (
        <StatusRing status={ringFor(item)} label="" className="size-4" />
      ) : (
        <BotIdenticon avatar={botAvatarFor(owner)} size="row" mood="waiting" />
      )}
    </span>
  );
}
