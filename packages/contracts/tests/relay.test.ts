import { expect, test } from "bun:test";
import * as Schema from "effect/Schema";
import { EnvironmentId, LinkedEnvironment, RelayFrame, WsTicketResponse } from "../src/index.ts";

test("relay frames preserve opaque socket data and reject invalid envelopes", () => {
  const decode = Schema.decodeUnknownSync(RelayFrame);
  const message: RelayFrame = { t: "ws.msg", sid: "s", data: "{ raw payload " };
  expect(decode(message)).toEqual(message);
  expect(() => decode({ ...message, data: {} })).toThrow();
  expect(() => decode({ t: "http.res", id: "r", status: 700, headers: {} })).toThrow();
  expect(() =>
    Schema.decodeUnknownSync(WsTicketResponse)({ ticket: "x", expiresAt: "bad" }),
  ).toThrow();
});

test("old and relay-aware linked environments both decode", () => {
  const decode = Schema.decodeUnknownSync(LinkedEnvironment);
  const legacy: LinkedEnvironment = {
    id: EnvironmentId.make("env_test"),
    name: "box",
    hostname: "box",
    os: "linux",
    arch: "x64",
    scuttleVersion: "1",
    status: "offline",
    localServer: "unknown",
    createdAt: "2026-12-12",
    lastSeenAt: null,
  };
  expect(decode(legacy)).toEqual(legacy);

  const current = { ...legacy, reachability: null, relayConnected: true };
  expect(decode(current)).toEqual(current);
});
