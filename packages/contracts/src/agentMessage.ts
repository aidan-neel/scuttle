import { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { CaptainAvatar } from "./captain.ts";

export const MessageAvatar = CaptainAvatar.check(
  Schema.makeFilter(
    (avatar) =>
      avatar.kind !== "image" ||
      /^data:image\/(png|jpeg|webp|gif);base64,[a-zA-Z0-9+/]+=*$/.test(avatar.url),
  ),
);
export const MessageSender = Schema.Struct({
  id: Schema.NonEmptyString,
  threadId: ThreadId,
  name: Schema.NonEmptyString,
  avatar: Schema.optionalKey(MessageAvatar),
  linked: Schema.Boolean,
});
export type MessageSender = typeof MessageSender.Type;

export const TurnRouting = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("agentMessage"),
    messageId: Schema.NonEmptyString,
    replyTo: Schema.NonEmptyString,
    sender: Schema.NullOr(MessageSender),
  }),
  Schema.Struct({
    kind: Schema.Literal("continuation"),
    originalTurnId: TurnId,
    previousTurnId: TurnId,
    origin: Schema.Literals(["user", "system"]),
  }),
]);
export type TurnRouting = typeof TurnRouting.Type;
