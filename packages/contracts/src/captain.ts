import { BOT_COLORS, BOT_SHAPES } from "@scuttle/shared/botAvatar";
import { AgentId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { AgentModelStack } from "./agent.ts";
import { ModelSelection } from "./provider.ts";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const Name = Schema.NonEmptyString;
export const CaptainAvatar = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("preset"),
    shape: Schema.Literals(BOT_SHAPES),
    color: Schema.Literals(BOT_COLORS),
  }),
  Schema.Struct({
    kind: Schema.Literal("emoji"),
    emoji: Schema.NonEmptyString,
    color: Schema.NonEmptyString,
  }),
  Schema.Struct({ kind: Schema.Literal("image"), url: Schema.NonEmptyString }),
]);
export type CaptainAvatar = typeof CaptainAvatar.Type;

export const CaptainLimits = Schema.Struct({
  maxBudgetUsd: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  maxTurns: Schema.NullOr(Count),
  maxConcurrentCrew: Count,
  allowedModels: Schema.Array(ModelSelection).check(Schema.isMaxLength(32)),
});
export type CaptainLimits = typeof CaptainLimits.Type;

const Visibility = Schema.Literals(["private", "shared"]);
const Interval = Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0)));
const NullableText = Schema.NullOr(Schema.String);
// agent.ts imports Thread, so keep the runtime schema independent of that module.
const Seat = Schema.optionalKey(ModelSelection);
const Stack = Schema.Struct({
  medium: Seat,
  high: Seat,
  ultra: Seat,
  coding: Seat,
  debugging: Seat,
  kernel: Seat,
  ml: Seat,
  nano: Seat,
  small: Seat,
  large: Seat,
  xlarge: Seat,
  max: Seat,
  design: Seat,
  agent: Seat,
  workhorse: Seat,
  review: Seat,
  fast: Seat,
} satisfies Record<keyof AgentModelStack, typeof Seat>);
export const CAPTAIN_STATUS_MAX_LENGTH = 80;
const CaptainStatus = Schema.NonEmptyString.check(Schema.isMaxLength(CAPTAIN_STATUS_MAX_LENGTH));

export const CaptainFacet = Schema.Struct({
  name: Name,
  avatar: CaptainAvatar,
  description: NullableText,
  alias: NullableText,
  visibility: Visibility,
  drivePath: Schema.String,
  limits: CaptainLimits,
  defaultModelStack: Stack,
  checkInIntervalMinutes: Interval,
  pinned: Schema.Boolean,
  legacyAgentId: Schema.NullOr(AgentId),
  /** What the captain is doing now, in its own words. Older servers leave it out. */
  status: Schema.NullOr(CaptainStatus).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
});
export type CaptainFacet = typeof CaptainFacet.Type;

export const CaptainCrewSummary = Schema.Struct({
  crewCount: Count,
  workingCrewCount: Count,
  crewNeedsYouCount: Count,
  ownNeedsYouCount: Count,
  openPrCount: Count,
  digestPreview: NullableText,
  activity: Schema.optionalKey(Schema.String),
});
export type CaptainCrewSummary = typeof CaptainCrewSummary.Type;

export const UpdateCaptainRequest = Schema.Struct({
  name: Schema.optionalKey(Name),
  avatar: Schema.optionalKey(CaptainAvatar),
  description: Schema.optionalKey(NullableText),
  alias: Schema.optionalKey(NullableText),
  visibility: Schema.optionalKey(Visibility),
  limits: Schema.optionalKey(CaptainLimits),
  defaultModelStack: Schema.optionalKey(Stack),
  checkInIntervalMinutes: Schema.optionalKey(Interval),
  pinned: Schema.optionalKey(Schema.Boolean),
});
export type UpdateCaptainRequest = typeof UpdateCaptainRequest.Type;

export const PromoteCaptainRequest = Schema.Struct({ ...UpdateCaptainRequest.fields, name: Name });
export type PromoteCaptainRequest = typeof PromoteCaptainRequest.Type;

export const CaptainDigest = Schema.Struct({
  path: Schema.NullOr(Schema.Literals(["DIGEST.md", "ONGOING.md", "NOTES.md"])),
  content: Schema.String,
  updatedAt: NullableText,
});
export type CaptainDigest = typeof CaptainDigest.Type;

export const CaptainQuietRun = Schema.Struct({
  id: Schema.NonEmptyString,
  threadId: ThreadId,
  source: Schema.String,
  summary: Schema.String,
  eventCount: Count,
  createdAt: Schema.String,
});
export type CaptainQuietRun = typeof CaptainQuietRun.Type;
