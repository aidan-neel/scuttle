import * as Schema from "effect/Schema";

export const RELAY_BODY_LIMIT = 21 * 1024 * 1024;
export const RELAY_FRAME_LIMIT = 32 * 1024 * 1024;

const Id = Schema.String.check(Schema.isBetweenLength(1, 128));
const httpFields = {
  id: Id,
  headers: Schema.Record(Schema.String, Schema.String),
  bodyBase64: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(4 * Math.ceil(RELAY_BODY_LIMIT / 3))),
  ),
};

export const RelayFrame = Schema.Union([
  Schema.Struct({
    t: Schema.Literal("http.req"),
    ...httpFields,
    method: Schema.Literals(["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"]),
    path: Schema.String.check(Schema.isBetweenLength(1, 16384)),
  }),
  Schema.Struct({
    t: Schema.Literal("http.res"),
    ...httpFields,
    status: Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 200, maximum: 599 })),
  }),
  Schema.Struct({ t: Schema.Literal("ws.open"), sid: Id }),
  Schema.Struct({ t: Schema.Literal("ws.msg"), sid: Id, data: Schema.String }),
  Schema.Struct({
    t: Schema.Literal("ws.close"),
    sid: Id,
    code: Schema.optionalKey(Schema.Number.check(Schema.isInt())),
    reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(123))),
  }),
  Schema.Struct({ t: Schema.Literal("ping") }),
  Schema.Struct({ t: Schema.Literal("pong") }),
]);
export type RelayFrame = typeof RelayFrame.Type;

export const WsTicketResponse = Schema.Struct({
  ticket: Schema.String.check(Schema.isBetweenLength(1, 200)),
  expiresAt: Schema.String.check(
    Schema.isMaxLength(40),
    Schema.makeFilter((date) => Number.isFinite(Date.parse(date))),
  ),
});
export type WsTicketResponse = typeof WsTicketResponse.Type;
