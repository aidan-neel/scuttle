import { expect, test } from "bun:test";
import { Gateway, KeyRing } from "../src/index.ts";

const setup = () => {
  const gateway = new Gateway({
    keys: new KeyRing({ kid: "k1", secret: "smoke-secret-0123456789" }),
  });
  gateway.roles.define("acme", "reader", [{ resource: "/tenants/acme/docs/*", actions: ["read"] }]);
  gateway.roles.assign("acme", "alice", "reader");
  const token = gateway.issue({
    sub: "alice",
    tenant: "acme",
    caps: [{ resource: "/tenants/acme/docs/*", actions: ["read"] }],
    ttlMs: 60_000,
  });
  return { gateway, token };
};

test("allows a permitted read and logs it", () => {
  const { gateway, token } = setup();
  const decision = gateway.authorize({ token, action: "read", path: "/tenants/acme/docs/a.txt" });
  expect(decision.allowed).toBe(true);
  expect(gateway.auditLog()).toHaveLength(1);
  expect(gateway.verifyAudit()).toBeNull();
});

test("denies an action the token does not carry", () => {
  const { gateway, token } = setup();
  const decision = gateway.authorize({ token, action: "write", path: "/tenants/acme/docs/a.txt" });
  expect(decision).toEqual({
    allowed: false,
    reason: "capability-denied",
    path: "/tenants/acme/docs/a.txt",
  });
});
