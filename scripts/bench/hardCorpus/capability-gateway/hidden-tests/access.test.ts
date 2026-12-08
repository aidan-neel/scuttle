import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  type AuditEntry,
  constantTimeEqual,
  covers,
  Gateway,
  KeyRing,
  normalizePath,
  verifyChain,
} from "../src/index.ts";

const setup = () => {
  let now = 5_000;
  const gateway = new Gateway({
    keys: new KeyRing({ kid: "k1", secret: "first-secret-0123456789" }),
    now: () => now,
  });
  gateway.roles.define("acme", "reader", [{ resource: "/tenants/acme/docs/*", actions: ["read"] }]);
  gateway.roles.define("acme", "writer", [
    { resource: "/tenants/acme/docs/*", actions: ["read", "write"] },
  ]);
  gateway.roles.define("globex", "reader", [{ resource: "/tenants/globex/*", actions: ["read"] }]);
  gateway.roles.assign("acme", "alice", "writer");
  gateway.roles.assign("acme", "bob", "reader");
  gateway.roles.assign("globex", "alice", "reader");
  const token = gateway.issue({
    sub: "alice",
    tenant: "acme",
    caps: [{ resource: "/tenants/acme/docs/*", actions: ["read", "write"] }],
    ttlMs: 60_000,
  });
  return { gateway, token, advance: (ms: number) => (now += ms) };
};

describe("path normalization", () => {
  test("collapses duplicate slashes and dot segments", () => {
    expect(normalizePath("/tenants//acme/./docs/a/../b/")).toEqual({
      ok: true,
      path: "/tenants/acme/docs/b",
    });
  });

  test("decodes percent-encoding exactly once", () => {
    expect(normalizePath("/tenants/acme/docs/my%20file")).toEqual({
      ok: true,
      path: "/tenants/acme/docs/my file",
    });
    expect(normalizePath("/tenants/acme/docs/%2e%2e/%2E%2E/globex/x")).toEqual({
      ok: true,
      path: "/tenants/globex/x",
    });
  });

  test("rejects double encoding, encoded separators, backslashes and NUL", () => {
    for (const raw of [
      "/tenants/acme/docs/%252e%252e/x",
      "/tenants/acme/docs/..%2Fsecrets",
      "/tenants/acme/docs/a%5Cb",
      "/tenants/acme/docs\\..\\x",
      "/tenants/acme/docs/a%00b",
      "/tenants/acme/docs/%zz",
      "relative/path",
    ]) {
      expect(normalizePath(raw).ok).toBe(false);
    }
  });

  test("rejects paths that climb above the root instead of clamping them", () => {
    expect(normalizePath("/../../tenants/acme/docs/x").ok).toBe(false);
    expect(normalizePath("/tenants/%2e%2e/%2e%2e/%2e%2e/etc").ok).toBe(false);
  });
});

describe("capability matching", () => {
  test("a prefix pattern matches only whole path segments", () => {
    const parent = { resource: "/tenants/acme/docs/*", actions: ["read"] };
    expect(covers(parent, { resource: "/tenants/acme/docs/a/b", actions: ["read"] })).toBe(true);
    expect(covers(parent, { resource: "/tenants/acme/docs/a/*", actions: ["read"] })).toBe(true);
    expect(covers(parent, { resource: "/tenants/acme/docs/*", actions: ["read"] })).toBe(true);
    expect(covers(parent, { resource: "/tenants/acme/docsx/a", actions: ["read"] })).toBe(false);
    expect(covers(parent, { resource: "/tenants/acme/docs", actions: ["read"] })).toBe(false);
    expect(covers({ resource: "/tenants/acme/docs/a", actions: ["*"] }, parent)).toBe(false);
  });
});

describe("authorization", () => {
  test("allows an action that the token and the subject's role both permit", () => {
    const { gateway, token } = setup();
    expect(
      gateway.authorize({ token, action: "write", path: "/tenants/acme/docs/plan.md" }),
    ).toEqual({
      allowed: true,
      reason: "ok",
      path: "/tenants/acme/docs/plan.md",
    });
  });

  test("traversal into another tenant is denied after normalization", () => {
    const { gateway, token } = setup();
    const decision = gateway.authorize({
      token,
      action: "read",
      path: "/tenants/acme/docs/%2e%2e/%2e%2e/globex/secrets",
    });
    expect(decision).toEqual({
      allowed: false,
      reason: "tenant-mismatch",
      path: "/tenants/globex/secrets",
    });
  });

  test("double-encoded traversal is rejected as a bad path", () => {
    const { gateway, token } = setup();
    const decision = gateway.authorize({
      token,
      action: "read",
      path: "/tenants/acme/docs/%252e%252e/x",
    });
    expect(decision.allowed).toBe(false);
    expect(decision.reason.startsWith("bad-path")).toBe(true);
  });

  test("a sibling directory that shares a name prefix is not covered", () => {
    const { gateway, token } = setup();
    expect(
      gateway.authorize({ token, action: "read", path: "/tenants/acme/docs-private/x" }).reason,
    ).toBe("capability-denied");
  });

  test("the role check applies to the delegate, and role changes apply immediately", () => {
    const { gateway, token } = setup();
    const child = gateway.delegate(token, {
      sub: "bob",
      caps: [{ resource: "/tenants/acme/docs/*", actions: ["write"] }],
      ttlMs: 1_000,
    });
    expect(
      gateway.authorize({ token: child, action: "write", path: "/tenants/acme/docs/x" }).reason,
    ).toBe("role-denied");
    gateway.roles.unassign("acme", "alice", "writer");
    expect(gateway.authorize({ token, action: "write", path: "/tenants/acme/docs/x" }).reason).toBe(
      "role-denied",
    );
  });

  test("a revoked ancestor denies the request", () => {
    const { gateway, token } = setup();
    const child = gateway.delegate(token, {
      sub: "bob",
      caps: [{ resource: "/tenants/acme/docs/*", actions: ["read"] }],
      ttlMs: 1_000,
    });
    const jti = JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString("utf8")).jti;
    gateway.revoke(jti);
    expect(
      gateway.authorize({ token: child, action: "read", path: "/tenants/acme/docs/x" }),
    ).toEqual({
      allowed: false,
      reason: "revoked",
      path: "/tenants/acme/docs/x",
    });
  });
});

describe("constant-time comparison", () => {
  test("compares correctly and tolerates unequal lengths and multibyte text", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
    expect(constantTimeEqual("", "")).toBe(true);
    expect(constantTimeEqual("é", "é")).toBe(false);
  });
});

describe("audit chain", () => {
  const filled = () => {
    const { gateway, token } = setup();
    gateway.authorize({ token, action: "read", path: "/tenants/acme/docs/a" });
    gateway.authorize({ token: "garbage", action: "read", path: "/tenants/acme/docs/a" });
    gateway.authorize({ token, action: "delete", path: "/tenants/acme/docs/a" });
    gateway.authorize({ token, action: "read", path: "/tenants/acme/docs/%252e" });
    gateway.authorize({ token, action: "write", path: "/tenants/acme/docs/b" });
    return gateway;
  };

  test("every decision, including malformed requests, is logged and linked", () => {
    const gateway = filled();
    const log = gateway.auditLog();
    expect(log.map((e) => e.decision)).toEqual(["allow", "deny", "deny", "deny", "allow"]);
    expect(log.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(log[0]!.prevHash).toBe("0".repeat(64));
    expect(log[1]!.prevHash).toBe(log[0]!.hash);
    expect(log[1]!.subject).toBeNull();
    expect(log[2]!.reason).toBe("capability-denied");
    expect(gateway.verifyAudit()).toBeNull();
  });

  test("editing any field of an entry is detected at that entry", () => {
    const log = filled().auditLog();
    const tampered: AuditEntry[] = log.map((e, i) => (i === 2 ? { ...e, decision: "allow" } : e));
    expect(verifyChain(tampered)).toBe(3);
  });

  test("a deleted or reordered entry breaks the chain", () => {
    const log = filled().auditLog();
    expect(verifyChain([log[0]!, log[2]!, log[3]!, log[4]!])).toBe(2);
    expect(verifyChain([log[0]!, log[2]!, log[1]!, log[3]!, log[4]!])).toBe(2);
  });

  test("recomputing one entry's hash still breaks the link to the next", () => {
    const log = filled().auditLog();
    const forged = { ...log[1]!, reason: "ok", decision: "allow" as const };
    const sorted = (value: Record<string, unknown>) =>
      JSON.stringify(
        Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, value[k]]),
        ),
      );
    const { hash: _drop, ...body } = forged;
    const rehashed = {
      ...forged,
      hash: createHash("sha256")
        .update(forged.prevHash + sorted(body))
        .digest("hex"),
    };
    expect(verifyChain([log[0]!, rehashed, ...log.slice(2)])).toBe(3);
  });

  test("returned audit entries are copies", () => {
    const gateway = filled();
    const log = gateway.auditLog();
    (log[0] as { decision: string }).decision = "deny";
    expect(gateway.verifyAudit()).toBeNull();
  });
});
