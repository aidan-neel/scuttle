import { AgentDelegationId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export const AgentErrorReason = Schema.Literals(["not-found", "invalid", "rejected", "conflict"]);
export type AgentErrorReason = typeof AgentErrorReason.Type;

export class AgentServiceError extends Schema.TaggedError<AgentServiceError>()(
  "AgentServiceError",
  {
    reason: AgentErrorReason,
    detail: Schema.String,
    /** The active worker that made this dispatch a duplicate. */
    existingWorkerId: Schema.optionalKey(AgentDelegationId),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export const notFound = (entity: string, id: string): AgentServiceError =>
  new AgentServiceError({ reason: "not-found", detail: `${entity} "${id}" was not found.` });

const mapper = (reason: AgentErrorReason) => (err: { readonly message: string }) =>
  new AgentServiceError({ reason, detail: err.message });

export const toRejectedError = mapper("rejected");
export const toNotFoundError = mapper("not-found");
export const toInvalidError = mapper("invalid");
