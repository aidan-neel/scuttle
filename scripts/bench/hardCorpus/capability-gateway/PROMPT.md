# Security-harden the capability gateway

This repository is a multi-tenant authorization gateway. It issues HMAC-signed capability tokens, lets holders delegate narrower tokens to others, checks every request against both the token and the subject's tenant roles (RBAC), and keeps a tamper-evident audit log. A security review found that the gateway can be bypassed in several ways. Fix every weakness so the gateway meets the contract below.

Keep the exported API in `src/index.ts`, use only Bun or Node built-ins, keep every source file under 500 lines, and add tests for what you fix.

## Tokens

- A token is `base64url(payload) + "." + base64url(HMAC-SHA256(secret, payloadSegment))`. The payload holds `jti, kid, sub, tenant, caps, iat, exp, parent, depth`. Root tokens have `parent: null` and `depth: 0`.
- `verify(token)` returns `{ ok: true, claims }` or `{ ok: false, reason }`. The reasons are:
  - `malformed`: not exactly two segments, the payload is not base64url, or the claims are not valid.
  - `unknown-key`: the payload names a key id the gateway never had.
  - `key-expired`: the key was rotated out more than `graceMs` ago.
  - `bad-signature`: the signature does not match. This includes empty, truncated or foreign signatures, and a verifier must never throw on them. Compare signatures with `constantTimeEqual`, which must accept strings of any length.
  - `expired`: `now >= exp`.
  - `unknown-token`: this gateway never issued the token.
  - `revoked`: the token or **any ancestor** was revoked.
- `KeyRing(initial, { graceMs = 300000 })` and `gateway.rotateKey(next)`: new tokens are signed with the newest key. A rotated-out key keeps verifying until `graceMs` after its own retirement, then fails with `key-expired`.

## Delegation (attenuation only)

`delegate(parentToken, { sub, caps, ttlMs })` creates a child token in the parent's tenant, at the parent's depth + 1. It throws `GatewayError` in these cases:

- `INVALID_TOKEN` when the parent does not verify.
- `DEPTH_EXCEEDED` when the child's depth would exceed `maxDepth` (default 3).
- `ESCALATION` when the child would gain anything:
  - Every child capability must be covered by a **single** parent capability. Covered means the same or fewer actions, where only a parent `"*"` covers a child `"*"`, and the same or a narrower resource.
  - The child must not outlive its parent: `now + ttlMs <= parent.exp`.

Capabilities are `{ resource, actions }`. A resource is an exact normalized path or a normalized path followed by `/*`. `/a/*` matches `/a/x` and `/a/x/y`, but not `/a` itself and not `/ab/x`. A `*` anywhere else, or a resource that is not normalized, fails with `VALIDATION`, and so do an empty `sub`, empty `caps`, or a `ttlMs` that is not a positive integer.

## Revocation

`revoke(jti)` revokes the token and every token delegated from it, directly or transitively, and returns all revoked ids sorted. Ancestors are unaffected. An unknown id throws `UNKNOWN_TOKEN`.

## Paths and authorization

`normalizePath(raw)` returns `{ ok: true, path }` or `{ ok: false, reason }`:

- The path must be absolute.
- Raw backslashes and NUL characters are rejected.
- Each `/`-separated segment is percent-decoded **exactly once**. Malformed encoding is rejected, and so is a decoded segment that contains `/`, `\`, NUL or `%` (encoded separators and double encoding).
- Empty segments and `.` are dropped. `..` removes the previous segment. A path that climbs above the root is rejected, not clamped.

`authorize({ token, action, path })` returns `{ allowed, reason, path }`, where `path` is the normalized path or `null`. Checks run in this order and the first failure is the reason:

1. `bad-path: <detail>`
2. the token's verify reason
3. `tenant-mismatch`: the normalized path is not under `/tenants/<token tenant>`
4. `capability-denied`
5. `role-denied`: the token's `sub` has no role in the token's tenant that permits the action on the path. Role changes apply immediately.

Otherwise the request is allowed with reason `ok`.

## Audit log

Every `authorize` call appends one entry, including denials and malformed requests: `{ decision, reason, action, path, subject, tenant, tokenId, seq, at, prevHash, hash }`.

- `seq` starts at 1. The first `prevHash` is 64 zeros. `path` is the normalized path, or the raw path when normalization failed. `subject`, `tenant` and `tokenId` are `null` when the token did not verify.
- `hash = sha256hex(prevHash + canonicalJson(entryWithoutHash))`, where `canonicalJson` sorts object keys.
- `auditLog()` returns copies. `verifyChain(entries)` returns the 1-based position of the first entry whose `seq`, `prevHash` or `hash` does not fit the chain, or `null`. Edited, deleted and reordered entries must all be detected. `gateway.verifyAudit()` checks the live log.
