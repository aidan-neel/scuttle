import { randomUUID } from "node:crypto";
import { type AuditEntry, AuditLog, verifyChain } from "./audit.ts";
import { attenuates, type Capability, isValidCapability, permits, Roles } from "./caps.ts";
import {
  canonicalJson,
  constantTimeEqual,
  fromBase64Url,
  hmacBase64Url,
  toBase64Url,
} from "./encoding.ts";
import type { KeyRing } from "./keys.ts";
import { normalizePath, tenantOf } from "./paths.ts";

export interface Claims {
  readonly jti: string;
  readonly kid: string;
  readonly sub: string;
  readonly tenant: string;
  readonly caps: ReadonlyArray<Capability>;
  readonly iat: number;
  readonly exp: number;
  readonly parent: string | null;
  readonly depth: number;
}

export type GatewayErrorCode =
  | "VALIDATION"
  | "INVALID_TOKEN"
  | "ESCALATION"
  | "DEPTH_EXCEEDED"
  | "UNKNOWN_TOKEN";

export class GatewayError extends Error {
  readonly code: GatewayErrorCode;

  constructor(code: GatewayErrorCode, message: string) {
    super(message);
    this.name = "GatewayError";
    this.code = code;
  }
}

export type Verification =
  | { readonly ok: true; readonly claims: Claims }
  | { readonly ok: false; readonly reason: string };

export interface Decision {
  readonly allowed: boolean;
  readonly reason: string;
  readonly path: string | null;
}

export interface GatewayOptions {
  readonly keys: KeyRing;
  readonly now?: () => number;
  readonly maxDepth?: number;
}

interface Issued {
  readonly parent: string | null;
  readonly children: Set<string>;
  revoked: boolean;
}

const isClaims = (value: unknown): value is Claims => {
  if (value === null || typeof value !== "object") return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c.jti === "string" &&
    typeof c.kid === "string" &&
    typeof c.sub === "string" &&
    typeof c.tenant === "string" &&
    Array.isArray(c.caps) &&
    typeof c.iat === "number" &&
    typeof c.exp === "number" &&
    (c.parent === null || typeof c.parent === "string") &&
    typeof c.depth === "number"
  );
};

export class Gateway {
  readonly roles = new Roles();
  readonly #keys: KeyRing;
  readonly #now: () => number;
  readonly #maxDepth: number;
  readonly #issued = new Map<string, Issued>();
  readonly #audit = new AuditLog();

  constructor(options: GatewayOptions) {
    this.#keys = options.keys;
    this.#now = options.now ?? Date.now;
    this.#maxDepth = options.maxDepth ?? 3;
  }

  rotateKey(next: { readonly kid: string; readonly secret: string }): void {
    this.#keys.rotate(next, this.#now());
  }

  issue(input: {
    readonly sub: string;
    readonly tenant: string;
    readonly caps: ReadonlyArray<Capability>;
    readonly ttlMs: number;
  }): string {
    this.#validate(input.sub, input.caps, input.ttlMs);
    if (!input.tenant || input.tenant.includes("/"))
      throw new GatewayError("VALIDATION", "tenant must be a single path segment");
    const now = this.#now();
    return this.#mint(
      { sub: input.sub, tenant: input.tenant, caps: input.caps },
      now,
      now + input.ttlMs,
      null,
      0,
    );
  }

  delegate(
    parentToken: string,
    input: {
      readonly sub: string;
      readonly caps: ReadonlyArray<Capability>;
      readonly ttlMs: number;
    },
  ): string {
    this.#validate(input.sub, input.caps, input.ttlMs);
    const parent = this.verify(parentToken);
    if (!parent.ok) throw new GatewayError("INVALID_TOKEN", `parent token is ${parent.reason}`);
    const claims = parent.claims;
    if (claims.depth + 1 > this.#maxDepth)
      throw new GatewayError("DEPTH_EXCEEDED", `delegation depth is limited to ${this.#maxDepth}`);
    if (!attenuates(claims.caps, input.caps))
      throw new GatewayError("ESCALATION", "delegated capabilities exceed the parent's");
    const now = this.#now();
    const exp = now + input.ttlMs;
    if (exp > claims.exp)
      throw new GatewayError("ESCALATION", "a delegated token cannot outlive its parent");
    return this.#mint(
      { sub: input.sub, tenant: claims.tenant, caps: input.caps },
      now,
      exp,
      claims.jti,
      claims.depth + 1,
    );
  }

  verify(token: string): Verification {
    const parts = typeof token === "string" ? token.split(".") : [];
    if (parts.length !== 2) return { ok: false, reason: "malformed" };
    const [payload, signature] = parts as [string, string];
    const json = fromBase64Url(payload);
    let claims: unknown;
    try {
      claims = json === null ? null : JSON.parse(json);
    } catch {
      claims = null;
    }
    if (!isClaims(claims)) return { ok: false, reason: "malformed" };
    const now = this.#now();
    const key = this.#keys.lookup(claims.kid, now);
    if (!key.ok) return { ok: false, reason: key.reason };
    if (!constantTimeEqual(hmacBase64Url(key.secret, payload), signature))
      return { ok: false, reason: "bad-signature" };
    if (now >= claims.exp) return { ok: false, reason: "expired" };
    if (!this.#issued.has(claims.jti)) return { ok: false, reason: "unknown-token" };
    for (
      let id: string | null = claims.jti;
      id !== null;
      id = this.#issued.get(id)?.parent ?? null
    ) {
      if (this.#issued.get(id)?.revoked) return { ok: false, reason: "revoked" };
    }
    return { ok: true, claims };
  }

  /** Revokes a token and every token delegated from it. Returns the revoked ids, sorted. */
  revoke(tokenId: string): ReadonlyArray<string> {
    if (!this.#issued.has(tokenId)) throw new GatewayError("UNKNOWN_TOKEN", `no token ${tokenId}`);
    const revoked: string[] = [];
    const queue = [tokenId];
    while (queue.length > 0) {
      const id = queue.pop()!;
      const entry = this.#issued.get(id)!;
      entry.revoked = true;
      revoked.push(id);
      queue.push(...entry.children);
    }
    return revoked.sort();
  }

  authorize(request: {
    readonly token: string;
    readonly action: string;
    readonly path: string;
  }): Decision {
    const normalized = normalizePath(request.path);
    const verified = this.verify(request.token);
    const claims = verified.ok ? verified.claims : null;
    const path = normalized.ok ? normalized.path : null;
    const reason = !normalized.ok
      ? `bad-path: ${normalized.reason}`
      : !verified.ok
        ? verified.reason
        : tenantOf(normalized.path) !== verified.claims.tenant
          ? "tenant-mismatch"
          : !permits(verified.claims.caps, request.action, normalized.path)
            ? "capability-denied"
            : !this.roles.permits(
                  verified.claims.tenant,
                  verified.claims.sub,
                  request.action,
                  normalized.path,
                )
              ? "role-denied"
              : "ok";
    const allowed = reason === "ok";
    this.#audit.append(
      {
        decision: allowed ? "allow" : "deny",
        reason,
        action: request.action,
        path: path ?? request.path,
        subject: claims?.sub ?? null,
        tenant: claims?.tenant ?? null,
        tokenId: claims?.jti ?? null,
      },
      this.#now(),
    );
    return { allowed, reason, path };
  }

  auditLog(): AuditEntry[] {
    return this.#audit.entries();
  }

  verifyAudit(): number | null {
    return verifyChain(this.#audit.entries());
  }

  #validate(sub: string, caps: ReadonlyArray<Capability>, ttlMs: number): void {
    if (typeof sub !== "string" || sub.length === 0)
      throw new GatewayError("VALIDATION", "sub must be a non-empty string");
    if (!Array.isArray(caps) || caps.length === 0 || !caps.every(isValidCapability))
      throw new GatewayError("VALIDATION", "caps must be a non-empty list of valid capabilities");
    if (!Number.isInteger(ttlMs) || ttlMs <= 0)
      throw new GatewayError("VALIDATION", "ttlMs must be a positive integer");
  }

  #mint(
    body: Pick<Claims, "sub" | "tenant" | "caps">,
    iat: number,
    exp: number,
    parent: string | null,
    depth: number,
  ): string {
    const { kid, secret } = this.#keys.active;
    const caps = body.caps.map((cap) => ({ resource: cap.resource, actions: [...cap.actions] }));
    const claims: Claims = { jti: randomUUID(), kid, ...body, caps, iat, exp, parent, depth };
    const payload = toBase64Url(canonicalJson(claims));
    this.#issued.set(claims.jti, { parent, children: new Set(), revoked: false });
    if (parent !== null) this.#issued.get(parent)?.children.add(claims.jti);
    return `${payload}.${hmacBase64Url(secret, payload)}`;
  }
}
