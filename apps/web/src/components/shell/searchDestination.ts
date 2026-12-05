import type { ThreadSearchMatch } from "@scuttle/contracts";
import type { TurnSearch } from "@/components/thread/turnSearch.ts";

type MessageDestination =
  | {
      readonly to: "/bots/$agentId";
      readonly params: { readonly agentId: string };
      readonly search: TurnSearch;
    }
  | {
      readonly to: "/threads/$threadId";
      readonly params: { readonly threadId: string };
      readonly search: TurnSearch;
    };

/** Where a message hit opens: its bot's page when a bot owns the thread, at the matched turn. */
export const messageDestination = (
  match: ThreadSearchMatch,
  owningAgentId: string | undefined,
): MessageDestination => {
  const search = match.turnId === undefined ? {} : { turnId: match.turnId };
  if (owningAgentId !== undefined) {
    return { to: "/bots/$agentId", params: { agentId: owningAgentId }, search };
  }

  return { to: "/threads/$threadId", params: { threadId: match.threadId }, search };
};
