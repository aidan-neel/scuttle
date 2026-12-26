import * as Schema from "effect/Schema";
import { EnvironmentId } from "./cloud.ts";
import { EnvironmentBinding } from "./environment.ts";

/** Ids of machines known only through the connection they opened to this one. */
export const LINK_ENVIRONMENT_ID_PREFIX = "link_";

export const isLinkEnvironmentId = (id: string | null | undefined): boolean =>
  id?.startsWith(LINK_ENVIRONMENT_ID_PREFIX) ?? false;

export const LeadLinkRequest = Schema.Struct({
  id: Schema.String,
  method: Schema.Literals(["GET", "POST"]),
  path: Schema.String,
  body: Schema.optionalKey(Schema.Unknown),
});
export type LeadLinkRequest = typeof LeadLinkRequest.Type;

export const LeadLinkReply = Schema.Struct({
  id: Schema.String,
  status: Schema.Int,
  body: Schema.Unknown,
});
export type LeadLinkReply = typeof LeadLinkReply.Type;

/**
 * A machine that kept a moved lead's workers polls the lead's machine with this. The lead's
 * machine often can't open a connection back, so its requests travel in the poll's answer.
 */
export const LeadLinkPoll = Schema.Struct({
  machine: EnvironmentBinding,
  aliases: Schema.Array(EnvironmentId),
  replies: Schema.Array(LeadLinkReply),
  /** False sends replies or a change notice without waiting for requests. */
  wait: Schema.Boolean,
  changed: Schema.Boolean,
});
export type LeadLinkPoll = typeof LeadLinkPoll.Type;

export const LeadLinkPollResult = Schema.Struct({ requests: Schema.Array(LeadLinkRequest) });
export type LeadLinkPollResult = typeof LeadLinkPollResult.Type;
