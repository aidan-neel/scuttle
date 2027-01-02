import type { TurnUsage } from "@scuttle/contracts";
import type { HarnessEvent, HarnessTurnResult } from "../providers/types.ts";

const consumedTokens = (usage: TurnUsage | undefined) =>
  usage !== undefined &&
  usage.contextTokens === undefined &&
  (usage.inputTokens > 0 ||
    usage.outputTokens > 0 ||
    (usage.cacheReadTokens ?? 0) > 0 ||
    (usage.cacheCreationTokens ?? 0) > 0);

// A billed message_start can precede every visible response, even on a cancelled turn.
export const hasBilledUsage = (report: Pick<HarnessTurnResult, "turnTotals" | "usage">) =>
  consumedTokens(report.turnTotals) || consumedTokens(report.usage);

export const showsModelWork = (event: HarnessEvent): boolean => {
  switch (event.kind) {
    case "usage":
      return hasBilledUsage(event);
    case "thinking.delta":
    case "assistant.delta":
    case "approval.requested":
      return true;
    case "assistant.replace":
      return event.author === "model";
    case "activity.started":
      return event.activityKind !== "compaction" && event.activityKind !== "error";
    default:
      return false;
  }
};
