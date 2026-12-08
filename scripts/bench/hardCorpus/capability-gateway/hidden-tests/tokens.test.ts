import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { type Capability, Gateway, GatewayError, KeyRing } from "../src/index.ts";

const SECRET = "first-secret-0123456789";

const setup = (graceMs = 60_000) => {
  let now = 1_000_000;
  const gateway = new Gateway({
    keys: new KeyRing({ kid: "k1", secret: SECRET }, { graceMs }),
    now: () => now,
  });
  gateway.roles.define("acme", "editor", [
    { resource: "/tenants/acme/*", actions: ["read", "write", "delete"] },
  ]);
  for (const user of ["alice", "bob", "carol", "dave"])
    gateway.roles.assign("acme", user, "editor");
  return { gateway, advance: (ms: number) => (now += ms) };
};

const docs: Capability = { resource: "/tenants/acme/docs/*", actions: ["read", "write"] };

const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof GatewayError) return error.code;
    throw error;
  }
  return "no error";
};

const payloadOf = (token: string) =>
  JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString("utf8"));

const forge = (claims: unknown, secret: string) => {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
};

describe("signatures", () => {
  test("a freshly issued token verifies and carries its claims", () => {
    const { gateway } = setup();
    const token = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 60_000 });
    const result = gateway.verify(token);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.claims.sub).toBe("alice");
      expect(result.claims.depth).toBe(0);
      expect(result.claims.parent).toBeNull();
    }
  });

  test("a payload edited to add capabilities fails the signature check", () => {
    const { gateway } = setup();
    const token = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 60_000 });
    const claims = payloadOf(token);
    claims.caps = [{ resource: "/tenants/acme/*", actions: ["*"] }];
    const tampered = `${Buffer.from(JSON.stringify(claims)).toString("base64url")}.${token.split(".")[1]}`;
    expect(gateway.verify(tampered)).toEqual({ ok: false, reason: "bad-signature" });
  });

  test("truncated, empty and foreign signatures are rejected without throwing", () => {
    const { gateway } = setup();
    const token = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 60_000 });
    const [payload, signature] = token.split(".") as [string, string];
    expect(gateway.verify(`${payload}.${signature.slice(0, 10)}`)).toEqual({
      ok: false,
      reason: "bad-signature",
    });
    expect(gateway.verify(`${payload}.`)).toEqual({ ok: false, reason: "bad-signature" });
    expect(gateway.verify(forge(payloadOf(token), "attacker-secret-0123456"))).toEqual({
      ok: false,
      reason: "bad-signature",
    });
  });

  test("structurally broken tokens are malformed", () => {
    const { gateway } = setup();
    for (const bad of [
      "",
      "abc",
      "a.b.c",
      "!!!.sig",
      `${Buffer.from("[1]").toString("base64url")}.x`,
    ]) {
      expect(gateway.verify(bad)).toEqual({ ok: false, reason: "malformed" });
    }
  });

  test("tokens expire at exactly exp", () => {
    const { gateway, advance } = setup();
    const token = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 1_000 });
    advance(999);
    expect(gateway.verify(token).ok).toBe(true);
    advance(1);
    expect(gateway.verify(token)).toEqual({ ok: false, reason: "expired" });
  });
});

describe("key rotation", () => {
  test("old tokens verify during the grace window and fail after it", () => {
    const { gateway, advance } = setup(10_000);
    const old = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 600_000 });
    gateway.rotateKey({ kid: "k2", secret: "second-secret-0123456789" });
    const fresh = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 600_000 });
    expect(payloadOf(fresh).kid).toBe("k2");
    advance(9_999);
    expect(gateway.verify(old).ok).toBe(true);
    advance(1);
    expect(gateway.verify(old)).toEqual({ ok: false, reason: "key-expired" });
    expect(gateway.verify(fresh).ok).toBe(true);
  });

  test("each retired key's grace runs from its own retirement", () => {
    const { gateway, advance } = setup(10_000);
    const t1 = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 600_000 });
    gateway.rotateKey({ kid: "k2", secret: "second-secret-0123456789" });
    advance(8_000);
    const t2 = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 600_000 });
    gateway.rotateKey({ kid: "k3", secret: "third-secret-01234567890" });
    advance(3_000);
    expect(gateway.verify(t1)).toEqual({ ok: false, reason: "key-expired" });
    expect(gateway.verify(t2).ok).toBe(true);
  });

  test("a token naming an unknown key id is rejected", () => {
    const { gateway } = setup();
    const token = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 60_000 });
    const claims = { ...payloadOf(token), kid: "k9" };
    expect(gateway.verify(forge(claims, SECRET))).toEqual({ ok: false, reason: "unknown-key" });
  });
});

describe("delegation", () => {
  test("a narrower delegation succeeds and records its parent", () => {
    const { gateway } = setup();
    const root = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 60_000 });
    const child = gateway.delegate(root, {
      sub: "bob",
      caps: [{ resource: "/tenants/acme/docs/report.txt", actions: ["read"] }],
      ttlMs: 30_000,
    });
    const verified = gateway.verify(child);
    expect(verified.ok && verified.claims.parent).toBe(payloadOf(root).jti);
    expect(verified.ok && verified.claims.tenant).toBe("acme");
    expect(verified.ok && verified.claims.depth).toBe(1);
  });

  test("delegation can never escalate actions, paths or lifetime", () => {
    const { gateway } = setup();
    const root = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 60_000 });
    const attempt = (caps: Capability[], ttlMs = 1_000) =>
      codeOf(() => gateway.delegate(root, { sub: "bob", caps, ttlMs }));
    expect(attempt([{ resource: "/tenants/acme/docs/*", actions: ["delete"] }])).toBe("ESCALATION");
    expect(attempt([{ resource: "/tenants/acme/docs/*", actions: ["*"] }])).toBe("ESCALATION");
    expect(attempt([{ resource: "/tenants/acme/*", actions: ["read"] }])).toBe("ESCALATION");
    expect(attempt([{ resource: "/tenants/acme/docs", actions: ["read"] }])).toBe("ESCALATION");
    expect(attempt([{ resource: "/tenants/acme/docs-archive/*", actions: ["read"] }])).toBe(
      "ESCALATION",
    );
    expect(attempt([{ resource: "/tenants/acme/docs/x", actions: ["read"] }], 60_001)).toBe(
      "ESCALATION",
    );
  });

  test("a child capability must fit inside one parent capability, not a union", () => {
    const { gateway } = setup();
    const root = gateway.issue({
      sub: "alice",
      tenant: "acme",
      caps: [
        { resource: "/tenants/acme/docs/*", actions: ["read"] },
        { resource: "/tenants/acme/docs/*", actions: ["write"] },
      ],
      ttlMs: 60_000,
    });
    expect(
      codeOf(() =>
        gateway.delegate(root, {
          sub: "bob",
          caps: [{ resource: "/tenants/acme/docs/a", actions: ["read", "write"] }],
          ttlMs: 1_000,
        }),
      ),
    ).toBe("ESCALATION");
  });

  test("delegation depth is limited", () => {
    const { gateway } = setup();
    let token = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 60_000 });
    for (const sub of ["bob", "carol", "dave"])
      token = gateway.delegate(token, { sub, caps: [docs], ttlMs: 1_000 });
    expect(codeOf(() => gateway.delegate(token, { sub: "eve", caps: [docs], ttlMs: 1_000 }))).toBe(
      "DEPTH_EXCEEDED",
    );
  });

  test("invalid parents and invalid capability shapes are rejected", () => {
    const { gateway } = setup();
    expect(codeOf(() => gateway.delegate("junk", { sub: "bob", caps: [docs], ttlMs: 1 }))).toBe(
      "INVALID_TOKEN",
    );
    expect(
      codeOf(() =>
        gateway.issue({
          sub: "a",
          tenant: "acme",
          caps: [{ resource: "/tenants/acme/../x", actions: ["read"] }],
          ttlMs: 1,
        }),
      ),
    ).toBe("VALIDATION");
    expect(
      codeOf(() =>
        gateway.issue({
          sub: "a",
          tenant: "acme",
          caps: [{ resource: "/tenants/*/x", actions: ["read"] }],
          ttlMs: 1,
        }),
      ),
    ).toBe("VALIDATION");
  });
});

describe("revocation", () => {
  test("revoking a token cascades to its descendants but not its ancestors", () => {
    const { gateway } = setup();
    const root = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 60_000 });
    const mid = gateway.delegate(root, { sub: "bob", caps: [docs], ttlMs: 30_000 });
    const leafA = gateway.delegate(mid, { sub: "carol", caps: [docs], ttlMs: 10_000 });
    const leafB = gateway.delegate(mid, { sub: "dave", caps: [docs], ttlMs: 10_000 });
    const revoked = gateway.revoke(payloadOf(mid).jti);
    expect(revoked).toEqual(
      [payloadOf(mid).jti, payloadOf(leafA).jti, payloadOf(leafB).jti].sort(),
    );
    expect(gateway.verify(root).ok).toBe(true);
    for (const token of [mid, leafA, leafB])
      expect(gateway.verify(token)).toEqual({ ok: false, reason: "revoked" });
  });

  test("a revoked token cannot mint new delegations", () => {
    const { gateway } = setup();
    const root = gateway.issue({ sub: "alice", tenant: "acme", caps: [docs], ttlMs: 60_000 });
    gateway.revoke(payloadOf(root).jti);
    expect(codeOf(() => gateway.delegate(root, { sub: "bob", caps: [docs], ttlMs: 1 }))).toBe(
      "INVALID_TOKEN",
    );
    expect(codeOf(() => gateway.revoke("nope"))).toBe("UNKNOWN_TOKEN");
  });
});
