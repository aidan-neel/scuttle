import type { HarnessEvent } from "../providers/types.ts";

/**
 * Whether the model has acted on the prompt: it wrote, thought, or used a tool. Session, usage,
 * compaction, and error events, and replies the CLI wrote itself, come from the CLI around the
 * model, so they don't count.
 */
export const showsModelWork = (event: HarnessEvent): boolean => {
  switch (event.kind) {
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
