import { describe, expect, it } from "bun:test";
import {
  DEFAULT_MCP_SESSION_TTL_MS,
  makeMcpSessionRegistry,
} from "../../src/mcp/McpSessionRegistry.ts";

describe("McpSessionRegistry", () => {
  it("issues base64url tokens, tracks idle TTL, and revokes by threadId", () => {
    let nowMs = 1_000_000;
    const registry = makeMcpSessionRegistry({ now: () => nowMs });
    const t1 = registry.issueToken({ threadId: "th-1", projectId: "proj-1" });
    const t2 = registry.issueToken({ threadId: "th-1", projectId: "proj-1" });
    const t3 = registry.issueToken({ threadId: "th-2", projectId: "proj-1" });
    expect(t1.token.length).toBeGreaterThanOrEqual(40);
    expect(t1.authorizationHeader).toBe(`Bearer ${t1.token}`);
    expect(registry.verifyAuthorization(null)).toBeNull();
    expect(registry.verifyAuthorization("Basic abc")).toBeNull();
    expect(registry.verifyAuthorization("Bearer wrong")).toBeNull();
    expect(registry.verifyAuthorization(t1.authorizationHeader)?.threadId).toBe("th-1");

    nowMs += DEFAULT_MCP_SESSION_TTL_MS - 1_000;
    expect(registry.verifyAuthorization(t1.authorizationHeader)).not.toBeNull();
    nowMs += 2_000;
    expect(registry.verifyAuthorization(t1.authorizationHeader)).not.toBeNull();
    expect(registry.cleanupExpired()).toBe(2);
    expect(registry.verifyAuthorization(t2.authorizationHeader)).toBeNull();
    expect(registry.verifyAuthorization(t3.authorizationHeader)).toBeNull();

    const t4 = registry.issueToken({ threadId: "th-1", projectId: "proj-1" });
    const t5 = registry.issueToken({ threadId: "th-2", projectId: "proj-1" });
    expect(registry.revokeThread("th-1")).toBe(2);
    expect(registry.verifyAuthorization(t1.authorizationHeader)).toBeNull();
    expect(registry.verifyAuthorization(t4.authorizationHeader)).toBeNull();
    expect(registry.verifyAuthorization(t5.authorizationHeader)?.threadId).toBe("th-2");
  });
});

describe("McpSessionRegistry verified-token cache", () => {
  it("returns a fresh context copy, expires idle tokens, and forgets revoked threads", () => {
    let nowMs = 5_000_000;
    const registry = makeMcpSessionRegistry({ now: () => nowMs });
    const token = registry.issueToken({ threadId: "th-cache", projectId: "proj-1" });

    const first = registry.verifyAuthorization(token.authorizationHeader);
    nowMs += 1_000;
    const second = registry.verifyAuthorization(token.authorizationHeader);
    expect(second?.threadId).toBe(first?.threadId);
    expect(second?.projectId).toBe(first?.projectId);
    expect(second?.createdAt).toBe(first?.createdAt);
    expect(second).not.toBe(first);
    expect(second?.lastSeenAt).toBe(5_001_000);

    nowMs += DEFAULT_MCP_SESSION_TTL_MS + 1;
    expect(registry.verifyAuthorization(token.authorizationHeader)).toBeNull();
    expect(registry.verifyAuthorization(token.authorizationHeader)).toBeNull();

    const other = registry.issueToken({ threadId: "th-keep", projectId: "proj-1" });
    expect(registry.verifyAuthorization(other.authorizationHeader)?.threadId).toBe("th-keep");
    expect(registry.revokeThread("th-keep")).toBe(1);
    expect(registry.verifyAuthorization(other.authorizationHeader)).toBeNull();
  });

  it("ignores wrong tokens even after a valid token was cached", () => {
    const nowMs = 9_000_000;
    const registry = makeMcpSessionRegistry({ now: () => nowMs });
    const token = registry.issueToken({ threadId: "th-1", projectId: "proj-1" });
    expect(registry.verifyAuthorization(token.authorizationHeader)?.threadId).toBe("th-1");
    expect(registry.verifyAuthorization(`Bearer ${token.token}x`)).toBeNull();
    expect(registry.verifyAuthorization("Bearer ")).toBeNull();
    expect(registry.verifyAuthorization("bearer  " + token.token)?.threadId).toBe("th-1");
  });
});
